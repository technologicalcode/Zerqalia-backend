import { AppError } from '../../common/errors/app-error';
import { RegisterDto } from './auth.dto';

export interface NormalizedRegister {
  name: string;
  email: string;
  password: string;
  acceptTerms: boolean;
  termsImplied: boolean;
  organizationName: string;
  legalName: string | null;
  taxId: string | null;
  countryCode: string;
  timezone: string;
  industry: string | null;
  idempotencyKey: string | null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const COUNTRY_RE = /^[A-Za-z]{2}$/;
const TAX_RE = /^[A-Za-z0-9.\-\/]{4,32}$/;

export function isValidTimezone(value: string): boolean {
  try {
    Intl.DateTimeFormat('en-US', { timeZone: value }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

function cleanName(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

export function normalizeRegisterInput(dto: RegisterDto, passwordMinLength: number): NormalizedRegister {
  const admin = dto.admin;
  const company = dto.company;
  const name = cleanName(admin?.name ?? dto.name ?? '');
  const email = (admin?.email ?? dto.email ?? '').toLowerCase().trim();
  const password = admin?.password ?? dto.password ?? '';
  const organizationName = cleanName(company?.name ?? dto.organizationName ?? '');
  const countryCode = (company?.countryCode ?? dto.countryCode ?? 'PE').trim().toUpperCase();
  const timezone = (company?.timezone ?? dto.timezone ?? 'America/Lima').trim();
  const legalName = cleanName(company?.legalName ?? dto.legalName ?? '') || null;
  const taxId = (company?.taxId ?? dto.taxId ?? '').trim().toUpperCase() || null;
  const industry = cleanName(company?.industry ?? dto.industry ?? '') || null;
  const acceptTermsRaw = admin?.acceptTerms ?? dto.acceptTerms;
  const termsImplied = acceptTermsRaw === undefined;
  const acceptTerms = acceptTermsRaw !== false;
  const idempotencyKey = dto.idempotencyKey?.trim() || null;

  if (name.length < 2 || name.length > 120) {
    throw AppError.validation('El nombre del administrador es obligatorio');
  }
  if (!EMAIL_RE.test(email) || email.length > 254) {
    throw AppError.validation('El correo no es válido');
  }
  if (password.length < passwordMinLength || password.length > 128) {
    throw AppError.validation(`La contraseña debe tener al menos ${passwordMinLength} caracteres`);
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    throw AppError.validation('La contraseña debe incluir letras y números');
  }
  if (organizationName.length < 2 || organizationName.length > 160) {
    throw AppError.validation('El nombre de la empresa es obligatorio');
  }
  if (!COUNTRY_RE.test(countryCode)) {
    throw AppError.validation('El código de país debe ser ISO de dos letras, por ejemplo PE');
  }
  if (!isValidTimezone(timezone) || timezone.length > 64) {
    throw AppError.validation('La zona horaria no es válida');
  }
  if (taxId && !TAX_RE.test(taxId)) {
    throw AppError.validation('El identificador fiscal no es válido');
  }
  if (!acceptTerms) {
    throw AppError.validation('Debes aceptar los términos vigentes');
  }

  return {
    name,
    email,
    password,
    acceptTerms,
    termsImplied,
    organizationName,
    legalName,
    taxId,
    countryCode,
    timezone,
    industry,
    idempotencyKey,
  };
}
