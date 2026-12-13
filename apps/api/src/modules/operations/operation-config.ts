import { AppError } from '../../common/errors/app-error';

const PATH_SEGMENT = /^[A-Za-z0-9_.@-]+$/;

/** Valida rutas HTTP sin plantillas `{param}`. */
export function assertValidPath(path: string): void {
  if (!path.startsWith('/') || path.includes('//') || path.includes('..')) {
    throw AppError.validation('La ruta no es válida');
  }
  const segments = path.split('/').filter(Boolean);
  for (const seg of segments) {
    if (!PATH_SEGMENT.test(seg)) {
      throw AppError.validation('La ruta contiene segmentos no permitidos');
    }
  }
}