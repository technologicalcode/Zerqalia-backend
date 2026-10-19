import { Injectable, Logger } from '@nestjs/common';
import {
  AuthMethod,
  ContextStatus,
  EnvironmentName,
  HttpMethod,
  IntegrationKind,
  IntegrationStatus,
  OperationLifecycle,
  UsageMetric,
} from '@prisma/client';
import axios from 'axios';
import {
  PERMISSIONS,
  PdfImportPreview,
  PdfImportPreviewSchema,
} from '@zerqalia/shared';
import { RequestAuth } from '../../common/auth/current-user';
import { requireOrg } from '../../common/auth/org-scope.util';
import { AppConfigService } from '../../common/config/app-config.service';
import { EncryptionService } from '../../common/crypto/encryption.service';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../common/prisma/prisma.service';
import { assertUrlPolicy, parseIntegrationUrl } from '../../common/ssrf/ssrf';
import { resolveAiClients } from '../ai/ai.registry';
import { AuditService } from '../audit/audit.service';
import { UsageService } from '../usage/usage.service';
import {
  extractPdfText,
  heuristicPdfPreview,
  looksLikeAuthEndpoint,
  sortOperationsAuthFirst,
} from './pdf-text.util';

const MAX_PDF_BYTES = 5 * 1024 * 1024;

export type PdfImportMode = 'bulk' | 'single';

const EXTRACT_SYSTEM = [
  'Eres un extractor de contratos API para ZERQALIA.',
  'Lee documentación en texto (extraída de un PDF) y responde SOLO JSON válido, sin markdown.',
  'Forma exacta:',
  '{"version":1,"suggestedIntegration":{"name":"string?","baseUrl":"https://host o http://localhost:...","authMethod":"NONE|API_KEY|BEARER|BASIC","authNotes":"string"},"operations":[{"selected":true,"kind":"auth|data","name":"string","httpMethod":"GET|POST","path":"/ruta","description":"string","purpose":"string","functionalDescription":"string","parameters":[{"name":"from","type":"date","required":true,"example":"2026-01-01","in":"query|path|body|header"}],"responseType":"application/json","fieldDefinitions":{"campo":"significado"},"restrictions":"string","authorizedRoles":["OWNER","ADMIN","ANALYST"],"permissionsNotes":"string","credentialsFromDocument":false,"credentials":{"apiKey":"","bearerToken":"","username":"","password":""}}],"notes":["string"]}',
  'Reglas:',
  '- Identifica y SEPARÁ el endpoint de autenticación (login/token/oauth/auth). Márcalo con kind:"auth". Es el más importante.',
  '- Pon primero la operación auth en el array operations.',
  '- suggestedIntegration.baseUrl = ruta principal / host base del API (sin path de operación).',
  '- Acepta baseUrl local (http://localhost, 127.0.0.1, .local) si el documento la trae; no la inventes.',
  '- Para cada operación incluye: path (ruta), purpose+functionalDescription (contexto), parameters, httpMethod (tipo de consulta), responseType (tipo de respuesta).',
  '- Si el PDF NO trae credenciales reales, credentialsFromDocument=false y deja credentials vacío (la UI las pedirá en la carta auth).',
  '- Si el PDF SÍ trae credenciales de ejemplo/demo, credentialsFromDocument=true y rellénalas en credentials (solo las del documento).',
  '- Prefiere operaciones GET de solo lectura para kind:"data".',
  '- No inventes hosts de metadata cloud (169.254, metadata.google).',
  '- Máximo 20 operaciones en modo masivo.',
  '- Si no hay datos claros, deja notes explicando la incertidumbre.',
].join('\n');

@Injectable()
export class PdfImportService {
  private readonly logger = new Logger(PdfImportService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly usage: UsageService,
    private readonly config: AppConfigService,
    private readonly encryption: EncryptionService,
  ) {}

  async previewForIntegration(
    auth: RequestAuth,
    integrationId: string,
    file: Express.Multer.File,
    mode: PdfImportMode = 'bulk',
  ) {
    const integration = await this.prisma.integration.findUnique({ where: { id: integrationId } });
    if (!integration) throw AppError.notFound();
    const membership = requireOrg(auth, integration.organizationId);
    if (!membership.permissions.includes(PERMISSIONS.INTEGRATIONS_WRITE)) throw AppError.forbidden();
    return this.previewFromFile(auth, integration.organizationId, file, mode, integrationId);
  }

  async previewForOrganization(
    auth: RequestAuth,
    organizationId: string,
    file: Express.Multer.File,
    mode: PdfImportMode = 'bulk',
  ) {
    const membership = requireOrg(auth, organizationId);
    if (!membership.permissions.includes(PERMISSIONS.INTEGRATIONS_WRITE)) throw AppError.forbidden();
    return this.previewFromFile(auth, organizationId, file, mode, null);
  }

  async confirmForOrganization(
    auth: RequestAuth,
    organizationId: string,
    previewRaw: unknown,
    mode: PdfImportMode = 'bulk',
  ) {
    const membership = requireOrg(auth, organizationId);
    if (!membership.permissions.includes(PERMISSIONS.INTEGRATIONS_WRITE)) throw AppError.forbidden();

    const preview = this.parsePreview(previewRaw, mode);
    const baseUrl = preview.suggestedIntegration.baseUrl?.trim();
    if (!baseUrl) {
      throw AppError.validation(
        'La previsualización debe incluir la ruta principal (baseUrl) para crear la fuente',
      );
    }
    this.assertPdfBaseUrl(baseUrl);
    this.assertAuthCredentials(preview);

    const selected = preview.operations.filter((op) => op.selected);
    if (!selected.length) {
      throw AppError.validation('Selecciona al menos una operación para cargar');
    }
    if (mode === 'single' && selected.length > 1) {
      throw AppError.validation('En modo unitario solo se puede cargar una ruta');
    }

    // Carga masiva: una fuente (Integration) por cada API seleccionada
    if (mode === 'bulk') {
      return this.confirmBulkOneFuentePerApi(auth, organizationId, membership, preview, selected);
    }

    const name =
      selected[0]?.name?.trim() ||
      preview.suggestedIntegration.name?.trim() ||
      `API desde PDF (${new Date().toISOString().slice(0, 10)})`;

    const integrationReservation = await this.usage.reserve({
      organizationId,
      metric: UsageMetric.INTEGRATIONS,
      amount: 1,
      description: 'Alta de integración desde PDF unitario',
    });

    let integrationId: string;
    try {
      const authMethod =
        (preview.suggestedIntegration.authMethod as AuthMethod) || AuthMethod.NONE;
      const integration = await this.prisma.integration.create({
        data: {
          organizationId,
          name: name.slice(0, 120),
          description: `${selected[0].httpMethod} ${selected[0].path}`,
          kind: IntegrationKind.REST,
          baseUrl: baseUrl.replace(/\/$/, ''),
          authMethod,
          authHeaderName: authMethod === AuthMethod.API_KEY ? 'X-API-Key' : null,
          allowedHeaders: [],
          environment: EnvironmentName.DEVELOPMENT,
          status: IntegrationStatus.DRAFT,
        },
      });
      integrationId = integration.id;
      await this.persistCredentials(integrationId, organizationId, preview);
      await this.usage.commit(integrationReservation.id, 1);
      await this.audit.record({
        organizationId,
        userId: auth.user.id,
        action: 'integration.create',
        resourceType: 'integration',
        resourceId: integrationId,
        metadata: { from: 'pdf_single' },
      });
    } catch (err) {
      await this.usage.release(integrationReservation.id);
      throw err;
    }

    const result = await this.confirm(auth, integrationId, preview, mode);
    return { ...result, integrationId };
  }

  /** Una fila en Fuentes por cada endpoint seleccionado del PDF. */
  private async confirmBulkOneFuentePerApi(
    auth: RequestAuth,
    organizationId: string,
    membership: ReturnType<typeof requireOrg>,
    preview: PdfImportPreview,
    selected: PdfImportPreview['operations'],
  ) {
    const baseUrl = preview.suggestedIntegration.baseUrl!.trim().replace(/\/$/, '');
    const authMethod =
      (preview.suggestedIntegration.authMethod as AuthMethod) || AuthMethod.NONE;

    const integrationReservation = await this.usage.reserve({
      organizationId,
      metric: UsageMetric.INTEGRATIONS,
      amount: selected.length,
      description: 'Alta masiva de fuentes desde PDF (1 por API)',
    });
    const operationsReservation = await this.usage.reserve({
      organizationId,
      metric: UsageMetric.OPERATIONS,
      amount: selected.length,
      description: 'Operaciones de carga masiva PDF',
    });

    const createdOperations: Array<{
      id: string;
      name: string;
      method: string;
      path: string;
      enabled: boolean;
      integrationId: string;
    }> = [];
    const createdIntegrations: Array<{ id: string; name: string; path: string }> = [];

    try {
      for (const op of selected) {
        if (!op.path.startsWith('/')) {
          throw AppError.validation(`La ruta debe comenzar por / (${op.name})`);
        }

        const fuenteName = fuenteNameFromOperation(op);
        const integration = await this.prisma.integration.create({
          data: {
            organizationId,
            name: fuenteName,
            description: `${op.httpMethod} ${op.path} · importada desde PDF`,
            kind: IntegrationKind.REST,
            baseUrl,
            authMethod,
            authHeaderName: authMethod === AuthMethod.API_KEY ? 'X-API-Key' : null,
            allowedHeaders: [],
            environment: EnvironmentName.DEVELOPMENT,
            status: IntegrationStatus.DRAFT,
          },
        });

        await this.persistCredentials(integration.id, organizationId, preview);

        const createdOp = await this.createOperationWithContext({
          auth,
          membership,
          organizationId,
          integrationId: integration.id,
          integrationName: integration.name,
          op,
        });
        if (!createdOp) {
          throw AppError.validation(`No se pudo crear la operación ${op.httpMethod} ${op.path}`);
        }

        createdIntegrations.push({
          id: integration.id,
          name: integration.name,
          path: op.path,
        });
        createdOperations.push({ ...createdOp, integrationId: integration.id });

        await this.audit.record({
          organizationId,
          userId: auth.user.id,
          action: 'integration.create',
          resourceType: 'integration',
          resourceId: integration.id,
          metadata: { from: 'pdf_bulk_per_api', path: op.path, method: op.httpMethod },
        });
      }

      await this.usage.commit(integrationReservation.id, createdIntegrations.length);
      await this.usage.commit(operationsReservation.id, createdOperations.length);
    } catch (err) {
      await this.usage.release(integrationReservation.id);
      await this.usage.release(operationsReservation.id);
      throw err;
    }

    await this.audit.record({
      organizationId,
      userId: auth.user.id,
      action: 'integration.pdf_confirm_bulk',
      resourceType: 'organization',
      resourceId: organizationId,
      metadata: {
        createdIntegrations: createdIntegrations.length,
        createdOperations: createdOperations.length,
      },
    });

    return {
      ok: true,
      createdOperations,
      createdIntegrations,
      integrationId: createdIntegrations[0]?.id,
      suggestedAuthMethod: authMethod,
      note: `Se crearon ${createdIntegrations.length} fuentes (una por API). Revísalas en Fuentes.`,
    };
  }

  async preview(auth: RequestAuth, integrationId: string, file: Express.Multer.File) {
    return this.previewForIntegration(auth, integrationId, file, 'bulk');
  }

  async confirm(
    auth: RequestAuth,
    integrationId: string,
    previewRaw: unknown,
    mode: PdfImportMode = 'bulk',
  ) {
    const integration = await this.prisma.integration.findUnique({ where: { id: integrationId } });
    if (!integration) throw AppError.notFound();
    const membership = requireOrg(auth, integration.organizationId);
    if (!membership.permissions.includes(PERMISSIONS.INTEGRATIONS_WRITE)) throw AppError.forbidden();

    const preview = this.parsePreview(previewRaw, mode);
    if (preview.suggestedIntegration.baseUrl?.trim()) {
      this.assertPdfBaseUrl(preview.suggestedIntegration.baseUrl.trim());
    }
    this.assertAuthCredentials(preview);

    const selected = preview.operations.filter((op) => op.selected);
    if (!selected.length) {
      throw AppError.validation('Selecciona al menos una operación para cargar');
    }
    if (mode === 'single' && selected.length > 1) {
      throw AppError.validation('En modo unitario solo se puede cargar una ruta');
    }

    const reservation = await this.usage.reserve({
      organizationId: integration.organizationId,
      metric: UsageMetric.OPERATIONS,
      amount: selected.length,
      description: 'Importación PDF de operaciones',
    });

    const created: Array<{ id: string; name: string; method: string; path: string; enabled: boolean }> =
      [];
    try {
      const baseUrl = preview.suggestedIntegration.baseUrl?.trim();
      if (baseUrl) {
        await this.prisma.integration.update({
          where: { id: integration.id },
          data: {
            baseUrl: baseUrl.replace(/\/$/, ''),
            authMethod:
              (preview.suggestedIntegration.authMethod as AuthMethod) || integration.authMethod,
            authHeaderName:
              preview.suggestedIntegration.authMethod === 'API_KEY'
                ? 'X-API-Key'
                : integration.authHeaderName,
          },
        });
      }
      await this.persistCredentials(integration.id, integration.organizationId, preview);

      await this.prisma.apiSpecification.create({
        data: {
          organizationId: integration.organizationId,
          integrationId: integration.id,
          title: preview.suggestedIntegration.name ?? 'Importación PDF',
          version: 'pdf-v1',
          sourceFormat: 'pdf',
          rawSpec: this.redactPreviewForStorage(preview) as object,
          createdById: auth.user.id,
        },
      });

      for (const op of selected) {
        if (!op.path.startsWith('/')) {
          throw AppError.validation(`La ruta debe comenzar por / (${op.name})`);
        }
        const createdOp = await this.createOperationWithContext({
          auth,
          membership,
          organizationId: integration.organizationId,
          integrationId: integration.id,
          integrationName: integration.name,
          op,
        });
        if (createdOp) {
          created.push(createdOp);
        }
      }

      await this.usage.commit(reservation.id, created.length);
    } catch (err) {
      await this.usage.release(reservation.id);
      throw err;
    }

    if (preview.suggestedIntegration.authMethod && preview.suggestedIntegration.authMethod !== 'NONE') {
      await this.audit.record({
        organizationId: integration.organizationId,
        userId: auth.user.id,
        action: 'integration.pdf_auth_hint',
        resourceType: 'integration',
        resourceId: integrationId,
        metadata: {
          authMethod: preview.suggestedIntegration.authMethod,
          authNotes: preview.suggestedIntegration.authNotes,
        },
      });
    }

    await this.audit.record({
      organizationId: integration.organizationId,
      userId: auth.user.id,
      action: 'integration.pdf_confirm',
      resourceType: 'integration',
      resourceId: integrationId,
      metadata: { created: created.length },
    });

    return {
      ok: true,
      createdOperations: created,
      suggestedAuthMethod: preview.suggestedIntegration.authMethod as AuthMethod,
      note:
        created.some((c) => c.enabled)
          ? 'Operaciones GET de datos cargadas con contexto aprobado cuando el rol lo permite. Revisa Fuentes para confirmar.'
          : 'Operaciones cargadas en borrador/pendiente de aprobación. Completa contexto y habilita las GET de datos.',
    };
  }

  private async previewFromFile(
    auth: RequestAuth,
    organizationId: string,
    file: Express.Multer.File,
    mode: PdfImportMode,
    integrationId: string | null,
  ) {
    this.assertPdfFile(file);
    const { text, pages } = await extractPdfText(file.buffer);
    if (text.length < 40) {
      throw AppError.validation('El PDF no contiene texto legible suficiente (¿es un escaneo sin OCR?)');
    }

    let preview = await this.buildPreview(text, file.originalname || 'documento.pdf', mode);
    preview = this.normalizePreview(preview);
    preview = this.applyMode(preview, mode, true);

    await this.audit.record({
      organizationId,
      userId: auth.user.id,
      action: 'integration.pdf_preview',
      resourceType: integrationId ? 'integration' : 'organization',
      resourceId: integrationId ?? organizationId,
      metadata: {
        filename: file.originalname,
        pages,
        operations: preview.operations.length,
        bytes: file.size,
        mode,
        baseUrl: preview.suggestedIntegration.baseUrl ?? null,
      },
    });

    return {
      preview,
      mode,
      document: {
        filename: file.originalname || 'documento.pdf',
        pages,
        characters: text.length,
        bytes: file.size,
      },
    };
  }

  private parsePreview(previewRaw: unknown, mode: PdfImportMode): PdfImportPreview {
    const parsed = PdfImportPreviewSchema.safeParse(previewRaw);
    if (!parsed.success) {
      throw AppError.validation('La previsualización PDF no es válida');
    }
    return this.applyMode(this.normalizePreview(parsed.data), mode, false);
  }

  private normalizePreview(preview: PdfImportPreview): PdfImportPreview {
    const operations = sortOperationsAuthFirst(
      preview.operations.map((op) => {
        const isAuth =
          op.kind === 'auth' || looksLikeAuthEndpoint(op.httpMethod, op.path, op.name);
        return {
          ...op,
          kind: isAuth ? ('auth' as const) : ('data' as const),
          responseType: op.responseType?.trim() || 'application/json',
          credentials: op.credentials ?? {
            apiKey: '',
            bearerToken: '',
            username: '',
            password: '',
          },
        };
      }),
    );

    let authMethod = preview.suggestedIntegration.authMethod;
    let authNotes = preview.suggestedIntegration.authNotes;
    if (operations.some((op) => op.kind === 'auth') && authMethod === 'NONE') {
      authMethod = 'BEARER';
      authNotes = authNotes || 'Se detectó un endpoint de autenticación.';
    }

    return {
      ...preview,
      suggestedIntegration: {
        ...preview.suggestedIntegration,
        authMethod,
        authNotes,
      },
      operations,
    };
  }

  private applyMode(
    preview: PdfImportPreview,
    mode: PdfImportMode,
    withNotes: boolean,
  ): PdfImportPreview {
    if (mode !== 'single') {
      return withNotes
        ? {
            ...preview,
            notes: [
              ...preview.notes,
              'Modo masivo: puedes seleccionar varias rutas antes de confirmar.',
              'El endpoint de autenticación aparece primero; completa credenciales si el PDF no las trae.',
            ],
          }
        : preview;
    }

    const preferred =
      preview.operations.find((op) => op.selected && op.kind === 'data' && op.httpMethod === 'GET') ??
      preview.operations.find((op) => op.selected && op.httpMethod === 'GET') ??
      preview.operations.find((op) => op.httpMethod === 'GET') ??
      preview.operations[0];
    if (!preferred) {
      throw AppError.validation('El PDF no contiene ninguna ruta utilizable');
    }

    const notes = withNotes
      ? [
          ...preview.notes,
          'Modo unitario: solo se acepta una ruta para esta nueva fuente.',
          preview.operations.length > 1
            ? `Se eligió ${preferred.httpMethod} ${preferred.path} entre ${preview.operations.length} detectadas.`
            : 'Una sola ruta detectada.',
        ]
      : preview.notes;

    return {
      ...preview,
      operations: [{ ...preferred, selected: true }],
      notes,
    };
  }

  /** Desarrollo: acepta localhost/red privada y HTTP. Producción: los revoca. */
  private assertPdfBaseUrl(baseUrl: string) {
    let url: URL;
    try {
      url = parseIntegrationUrl(baseUrl);
    } catch {
      throw AppError.validation('La ruta principal (baseUrl) no es una URL válida');
    }

    try {
      assertUrlPolicy(url, this.config.ssrfPolicy);
    } catch {
      if (this.config.isProd) {
        throw AppError.validation(
          'En producción no se permiten HTTP local ni redes privadas. Usa un host HTTPS público.',
        );
      }
      throw AppError.validation('La ruta principal (baseUrl) no está permitida');
    }
  }

  private assertAuthCredentials(preview: PdfImportPreview) {
    const authOps = preview.operations.filter((op) => op.selected && op.kind === 'auth');
    if (!authOps.length) return;
    if (preview.suggestedIntegration.authMethod === 'NONE') return;

    for (const op of authOps) {
      if (op.credentialsFromDocument) continue;
      if (hasCredentials(op.credentials, preview.suggestedIntegration.authMethod)) continue;
      throw AppError.validation(
        `El endpoint de autenticación ${op.httpMethod} ${op.path} requiere credenciales. Complétalas en su carta antes de confirmar.`,
      );
    }
  }

  private async persistCredentials(
    integrationId: string,
    organizationId: string,
    preview: PdfImportPreview,
  ) {
    const authOp = preview.operations.find((op) => op.kind === 'auth' && op.selected);
    const creds = authOp?.credentials;
    if (!creds) return;

    const payload: Record<string, string> = {};
    if (creds.apiKey?.trim()) payload.apiKey = creds.apiKey.trim();
    if (creds.bearerToken?.trim()) payload.bearerToken = creds.bearerToken.trim();
    if (creds.username?.trim()) payload.username = creds.username.trim();
    if (creds.password?.trim()) payload.password = creds.password.trim();
    if (!Object.keys(payload).length) return;

    await this.prisma.integrationSecret.deleteMany({ where: { integrationId } });
    await this.prisma.integrationSecret.create({
      data: {
        organizationId,
        integrationId,
        ciphertext: this.encryption.encrypt(JSON.stringify(payload)),
      },
    });
  }

  private redactPreviewForStorage(preview: PdfImportPreview): PdfImportPreview {
    return {
      ...preview,
      operations: preview.operations.map((op) => ({
        ...op,
        credentials: { apiKey: '', bearerToken: '', username: '', password: '' },
      })),
    };
  }

  private async createOperationWithContext(input: {
    auth: RequestAuth;
    membership: ReturnType<typeof requireOrg>;
    organizationId: string;
    integrationId: string;
    integrationName: string;
    op: PdfImportPreview['operations'][number];
  }): Promise<{ id: string; name: string; method: string; path: string; enabled: boolean } | null> {
    const { auth, membership, organizationId, integrationId, integrationName, op } = input;
    const slug = `${op.httpMethod.toLowerCase()}-${op.path.replace(/[^a-zA-Z0-9]+/g, '-')}`.replace(
      /^-|-$/g,
      '',
    ).slice(0, 80);

    const existing = await this.prisma.operation.findUnique({
      where: {
        organizationId_integrationId_slug: {
          organizationId,
          integrationId,
          slug,
        },
      },
    });
    if (existing) return null;

    const argumentSchema = parametersToArgumentSchema(op.parameters);
    const isAuth = op.kind === 'auth';
    const isGetData = !isAuth && op.httpMethod === 'GET';
    const createdOp = await this.prisma.operation.create({
      data: {
        organizationId,
        integrationId,
        name: op.name.trim(),
        slug,
        description: op.description || op.functionalDescription.slice(0, 500),
        httpMethod: op.httpMethod as HttpMethod,
        path: op.path,
        argumentSchema: argumentSchema as object,
        lifecycle: isGetData ? OperationLifecycle.ENABLED : OperationLifecycle.DRAFT,
        enabled: false,
      },
    });

    const context = await this.prisma.operationContextVersion.create({
      data: {
        organizationId,
        operationId: createdOp.id,
        version: 1,
        status: ContextStatus.PENDING_APPROVAL,
        purpose: op.purpose,
        functionalDescription: [
          op.functionalDescription,
          op.responseType ? `Tipo de respuesta: ${op.responseType}.` : '',
          isAuth ? 'Endpoint de autenticación.' : '',
        ]
          .filter(Boolean)
          .join(' '),
        sourceSystem: integrationName,
        businessRules: op.permissionsNotes || '',
        fieldDefinitions: {
          ...op.fieldDefinitions,
          __responseType: op.responseType,
          __kind: op.kind,
        } as object,
        examples: Object.fromEntries(
          op.parameters.filter((p) => p.example).map((p) => [p.name, p.example]),
        ) as object,
        restrictions: op.restrictions || '',
        relatedOperations: [],
        authorizedRoles: op.authorizedRoles,
        createdById: auth.user.id,
      },
    });

    let enabled = false;
    if (
      isGetData &&
      membership.permissions.includes(PERMISSIONS.CONTEXTS_APPROVE) &&
      membership.permissions.includes(PERMISSIONS.OPERATIONS_WRITE)
    ) {
      await this.prisma.operationContextVersion.update({
        where: { id: context.id },
        data: {
          status: ContextStatus.APPROVED,
          approvedById: auth.user.id,
          approvedAt: new Date(),
        },
      });
      await this.prisma.operation.update({
        where: { id: createdOp.id },
        data: { enabled: true, lifecycle: OperationLifecycle.ENABLED },
      });
      enabled = true;
    }

    return {
      id: createdOp.id,
      name: createdOp.name,
      method: createdOp.httpMethod,
      path: createdOp.path,
      enabled,
    };
  }

  private assertPdfFile(file?: Express.Multer.File) {
    if (!file?.buffer?.length) throw AppError.validation('Debes subir un archivo PDF');
    if (file.size > MAX_PDF_BYTES) {
      throw AppError.validation('El PDF no puede superar 5 MB');
    }
    const mime = (file.mimetype || '').toLowerCase();
    const name = (file.originalname || '').toLowerCase();
    if (mime !== 'application/pdf' && !name.endsWith('.pdf')) {
      throw AppError.validation('Solo se aceptan archivos PDF');
    }
  }

  private async buildPreview(
    text: string,
    filename: string,
    mode: PdfImportMode,
  ): Promise<PdfImportPreview> {
    const fallback = PdfImportPreviewSchema.parse(heuristicPdfPreview(text, filename));
    const clients = resolveAiClients(this.config.env);
    if (!clients.length || this.config.env.AI_PROVIDER === 'mock') {
      return fallback;
    }

    // PDF multi-página: más tiempo y tokens que el chat normal
    const pdfTimeoutMs = Math.max(this.config.env.AI_TIMEOUT_MS, 90_000);
    const pdfMaxTokens = Math.max(this.config.env.AI_MAX_TOKENS, 6_000);

    for (const client of clients) {
      try {
        const response = await axios.post(
          `${client.baseUrl.replace(/\/$/, '')}/chat/completions`,
          {
            model: client.model,
            temperature: 0,
            max_tokens: pdfMaxTokens,
            response_format: { type: 'json_object' },
            messages: [
              {
                role: 'system',
                content:
                  mode === 'single'
                    ? `${EXTRACT_SYSTEM}\n- Modo unitario: prioriza una operación GET de datos (máximo 1). Si hay auth, menciónala en notes.`
                    : `${EXTRACT_SYSTEM}\n- Extrae TODOS los endpoints del índice/documentación (no solo auth).`,
              },
              {
                role: 'user',
                content: JSON.stringify({
                  filename,
                  mode,
                  documentation: text.slice(0, 60_000),
                }),
              },
            ],
          },
          {
            headers: {
              Authorization: `Bearer ${client.apiKey}`,
              'Content-Type': 'application/json',
            },
            timeout: pdfTimeoutMs,
          },
        );
        const content = response.data?.choices?.[0]?.message?.content;
        const raw = typeof content === 'string' ? JSON.parse(content) : content;
        const parsed = PdfImportPreviewSchema.safeParse(raw);
        if (parsed.success) {
          // Si la IA trae menos rutas que la heurística, preferimos la heurística (más completa)
          if (parsed.data.operations.length + 1 < fallback.operations.length) {
            this.logger.warn(
              `IA ${client.name} devolvió ${parsed.data.operations.length} ops vs heurística ${fallback.operations.length}; se usa heurística`,
            );
            return {
              ...fallback,
              notes: [
                ...fallback.notes,
                `IA (${client.name}) incompleta; se usó extracción local del documento.`,
              ],
            };
          }
          return {
            ...parsed.data,
            notes: [
              ...parsed.data.notes,
              `Extracción asistida por IA (${client.name}). Revisa antes de confirmar.`,
            ],
          };
        }
        this.logger.warn(`IA ${client.name} devolvió JSON inválido para PDF; se prueba siguiente`);
      } catch (err) {
        this.logger.warn(
          `IA ${client.name} falló en extracción PDF: ${err instanceof Error ? err.message : 'error'}`,
        );
      }
    }

    return fallback;
  }
}

function fuenteNameFromOperation(op: PdfImportPreview['operations'][number]): string {
  const label = (op.purpose || op.name || op.path).trim();
  const route = `${op.httpMethod} ${op.path}`;
  const combined = label.includes(op.path) ? label : `${label} · ${route}`;
  return combined.slice(0, 120);
}

function hasCredentials(
  credentials: PdfImportPreview['operations'][number]['credentials'] | undefined,
  authMethod: string,
): boolean {
  if (!credentials) return false;
  if (authMethod === 'API_KEY') return Boolean(credentials.apiKey?.trim());
  if (authMethod === 'BEARER') {
    return Boolean(
      credentials.bearerToken?.trim() ||
        credentials.apiKey?.trim() ||
        (credentials.username?.trim() && credentials.password?.trim()),
    );
  }
  if (authMethod === 'BASIC') {
    return Boolean(credentials.username?.trim() && credentials.password?.trim());
  }
  return Boolean(
    credentials.apiKey?.trim() ||
      credentials.bearerToken?.trim() ||
      (credentials.username?.trim() && credentials.password?.trim()),
  );
}

function parametersToArgumentSchema(
  parameters: PdfImportPreview['operations'][number]['parameters'],
): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const param of parameters) {
    const type =
      param.type === 'number' ? 'number' : param.type === 'boolean' ? 'boolean' : 'string';
    const where =
      param.in === 'path'
        ? 'Path'
        : param.in === 'body'
          ? 'Body'
          : param.in === 'header'
            ? 'Header'
            : 'Query';
    properties[param.name] = {
      type,
      description: `${where} param ${param.name}`,
      ...(param.type === 'date' ? { format: 'date' } : {}),
      ...(param.example ? { examples: [param.example] } : {}),
    };
    if (param.required) required.push(param.name);
  }
  return {
    type: 'object',
    additionalProperties: false,
    properties,
    required,
  };
}
