import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { ErrorCodes } from '@zerqalia/shared';
import { AppError } from '../../common/errors/app-error';

const ajv = new Ajv({ allErrors: true, coerceTypes: false, removeAdditional: false });
addFormats(ajv);

export function validateArguments(
  schema: Record<string, unknown>,
  args: Record<string, unknown>,
): Record<string, unknown> {
  if (schema.additionalProperties !== false) {
    schema = { ...schema, additionalProperties: false };
  }
  const validate = ajv.compile(schema);
  const ok = validate(args);
  if (!ok) {
    throw new AppError(
      ErrorCodes.ARGUMENTS_INVALID,
      'Los argumentos de la operación no son válidos',
      400,
      validate.errors,
    );
  }
  for (const key of Object.keys(args)) {
    const value = args[key];
    if (typeof value === 'string' && /[;<>`]|\$\(|\b(select|drop|insert|update|delete)\b/i.test(value)) {
      throw new AppError(ErrorCodes.ARGUMENTS_INVALID, 'Argumento rechazado por contenido no permitido', 400);
    }
  }
  return args;
}
