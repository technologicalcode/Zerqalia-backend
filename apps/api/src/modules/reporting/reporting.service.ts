import { Injectable, Logger } from '@nestjs/common';
import { ReportFormat, ReportStatus, UsageMetric } from '@prisma/client';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { PERMISSIONS } from '@zerqalia/shared';
import { RequestAuth } from '../../common/auth/current-user';
import { requireOrg } from '../../common/auth/org-scope.util';
import { AppConfigService } from '../../common/config/app-config.service';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../common/prisma/prisma.service';
import { StorageService } from '../../common/storage/storage.service';
import { QueueService } from '../../common/queue/queue.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { UsageService } from '../usage/usage.service';
import { NormalizedResult } from '../execution/result-normalizer';

@Injectable()
export class ReportingService {
  private readonly logger = new Logger(ReportingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly queue: QueueService,
    private readonly usage: UsageService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly config: AppConfigService,
  ) {}

  async create(auth: RequestAuth, executionId: string, format: ReportFormat) {
    const run = await this.prisma.executionRun.findUnique({ where: { id: executionId } });
    if (!run) throw AppError.notFound();
    const membership = requireOrg(auth, run.organizationId);
    if (!membership.permissions.includes(PERMISSIONS.REPORTS_CREATE)) throw AppError.forbidden();
    if (!run.resultSummary) throw AppError.validation('La ejecución aún no tiene resultados');

    await this.usage.reserve({
      organizationId: run.organizationId,
      metric: UsageMetric.REPORTS,
      amount: 1,
      executionId: run.id,
      description: `Reporte ${format}`,
    });

    const report = await this.prisma.report.create({
      data: {
        organizationId: run.organizationId,
        executionId: run.id,
        conversationId: run.conversationId,
        userId: auth.user.id,
        format,
        title: `Reporte ${format} — ${run.question.slice(0, 80)}`,
        expiresAt: new Date(Date.now() + this.config.env.REPORT_EXPIRES_DAYS * 24 * 60 * 60 * 1000),
      },
    });
    await this.queue.enqueueReport(report.id);
    await this.audit.record({
      organizationId: run.organizationId,
      userId: auth.user.id,
      action: 'report.queued',
      resourceType: 'report',
      resourceId: report.id,
    });
    return report;
  }

  async list(auth: RequestAuth, organizationId: string) {
    requireOrg(auth, organizationId);
    return this.prisma.report.findMany({
      where: { organizationId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  async get(auth: RequestAuth, reportId: string) {
    const report = await this.prisma.report.findUnique({ where: { id: reportId } });
    if (!report) throw AppError.notFound();
    requireOrg(auth, report.organizationId);
    if (report.expiresAt < new Date() && report.status === ReportStatus.READY) {
      await this.prisma.report.update({
        where: { id: reportId },
        data: { status: ReportStatus.EXPIRED },
      });
      report.status = ReportStatus.EXPIRED;
    }
    return report;
  }

  async download(auth: RequestAuth, reportId: string) {
    const report = await this.get(auth, reportId);
    const membership = auth.memberships.find((m) => m.organizationId === report.organizationId);
    if (!membership?.permissions.includes(PERMISSIONS.REPORTS_DOWNLOAD)) throw AppError.forbidden();
    if (report.status !== ReportStatus.READY || !report.storageKey) {
      throw AppError.validation('El reporte no está disponible para descarga');
    }
    return {
      stream: await this.storage.getStream(report.storageKey),
      filename: report.filename ?? `reporte.${report.format.toLowerCase()}`,
      contentType:
        report.format === ReportFormat.XLSX
          ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          : 'application/pdf',
    };
  }

  async process(reportId: string): Promise<void> {
    const report = await this.prisma.report.findUnique({ where: { id: reportId } });
    if (!report) return;
    try {
      await this.prisma.report.update({
        where: { id: reportId },
        data: { status: ReportStatus.PROCESSING },
      });
      const run = await this.prisma.executionRun.findUnique({ where: { id: report.executionId } });
      if (!run?.resultSummary) throw new Error('Sin resultados');
      const result = run.resultSummary as unknown as NormalizedResult;
      const buffer =
        report.format === ReportFormat.XLSX
          ? await this.buildExcel(report.title, result, run.question)
          : await this.buildPdf(report.title, result, run.question);
      const ext = report.format === ReportFormat.XLSX ? 'xlsx' : 'pdf';
      const key = `${report.organizationId}/${report.id}.${ext}`;
      await this.storage.put(key, buffer);
      await this.prisma.report.update({
        where: { id: reportId },
        data: {
          status: ReportStatus.READY,
          storageKey: key,
          byteSize: buffer.length,
          filename: `${slug(report.title)}.${ext}`,
        },
      });
      await this.notifications.notify({
        organizationId: report.organizationId,
        userId: report.userId,
        kind: 'REPORT_READY',
        title: 'Reporte listo',
        body: `El archivo ${ext.toUpperCase()} ya se puede descargar.`,
        resourceType: 'report',
        resourceId: report.id,
      });
    } catch (err) {
      this.logger.error({ err, reportId }, 'report_failed');
      await this.prisma.report.update({
        where: { id: reportId },
        data: {
          status: ReportStatus.FAILED,
          errorMessage: err instanceof Error ? err.message.slice(0, 400) : 'Error',
        },
      });
    }
  }

  private async buildExcel(title: string, result: NormalizedResult, question: string): Promise<Buffer> {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'ZERQALIA';
    wb.created = new Date();
    const cover = wb.addWorksheet('Resumen');
    cover.addRow(['ZERQALIA']);
    cover.addRow(['Conecta. Pregunta. Comprende.']);
    cover.addRow(['Título', title]);
    cover.addRow(['Pregunta', question]);
    cover.addRow(['Generado (UTC)', new Date().toISOString()]);
    cover.addRow(['Demostración', result.demo ? 'sí' : 'no']);
    result.notes.forEach((n) => cover.addRow(['Nota', n]));
    for (const table of result.tables) {
      const sheet = wb.addWorksheet(table.name.slice(0, 30));
      sheet.addRow(table.columns);
      for (const row of table.rows) {
        sheet.addRow(table.columns.map((c) => row[c] ?? ''));
      }
    }
    const buf = await wb.xlsx.writeBuffer();
    return Buffer.from(buf);
  }

  private async buildPdf(title: string, result: NormalizedResult, question: string): Promise<Buffer> {
    const doc = new PDFDocument({ margin: 50 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));
    doc.fontSize(18).text('ZERQALIA');
    doc.fontSize(10).text('Conecta. Pregunta. Comprende.');
    doc.moveDown();
    doc.fontSize(14).text(title);
    doc.fontSize(10).text(`Pregunta: ${question}`);
    doc.text(`Generado (UTC): ${new Date().toISOString()}`);
    if (result.demo) doc.text('Nota: este reporte usa datos de demostración.');
    result.notes.forEach((n) => doc.text(`• ${n}`));
    for (const table of result.tables) {
      doc.moveDown();
      doc.fontSize(12).text(table.name);
      table.rows.slice(0, 40).forEach((row) => {
        doc.fontSize(9).text(table.columns.map((c) => `${c}: ${row[c] ?? ''}`).join(' | '));
      });
    }
    doc.end();
    return done;
  }
}

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'reporte';
}
