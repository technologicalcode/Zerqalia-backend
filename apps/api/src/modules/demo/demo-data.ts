export interface Atencion {
  id: string;
  fecha: string;
  especialidad: string;
  medico: string;
  estado: 'confirmada' | 'pendiente' | 'programada' | 'cancelada';
  duracionMinutos: number;
  fuente: 'norte' | 'sur';
}

function day(year: number, month: number, d: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function buildMonth(
  fuente: 'norte' | 'sur',
  year: number,
  month: number,
  prefix: string,
  mix: Array<[string, string, Atencion['estado'], number]>,
): Atencion[] {
  return mix.map((row, i) => ({
    id: `${prefix}-${i + 1}`,
    fecha: day(year, month, 2 + (i % 26)),
    especialidad: row[0],
    medico: row[1],
    estado: row[2],
    duracionMinutos: row[3],
    fuente,
  }));
}

export function atencionesFor(now = new Date()): { norte: Atencion[]; sur: Atencion[] } {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth() + 1;
  const prev = month === 1 ? 12 : month - 1;
  const prevYear = month === 1 ? year - 1 : year;

  const norteCurrent: Array<[string, string, Atencion['estado'], number]> = [
    ['Cardiología', 'Dra. A. Ruiz', 'confirmada', 30],
    ['Cardiología', 'Dr. E. Salgado', 'confirmada', 25],
    ['Pediatría', 'Dra. L. Gómez', 'pendiente', 20],
    ['Traumatología', 'Dr. H. Velasco', 'programada', 40],
    ['Cardiología', 'Dr. E. Salgado', 'confirmada', 30],
    ['Cardiología', 'Dra. A. Ruiz', 'confirmada', 35],
    ['Dermatología', 'Dra. P. Nieto', 'cancelada', 15],
    ['Pediatría', 'Dra. L. Gómez', 'confirmada', 20],
  ];
  const nortePrev: Array<[string, string, Atencion['estado'], number]> = [
    ['Cardiología', 'Dra. A. Ruiz', 'confirmada', 30],
    ['Pediatría', 'Dra. L. Gómez', 'confirmada', 20],
    ['Traumatología', 'Dr. H. Velasco', 'confirmada', 40],
    ['Cardiología', 'Dr. E. Salgado', 'pendiente', 25],
    ['Dermatología', 'Dra. P. Nieto', 'confirmada', 15],
  ];
  const surCurrent: Array<[string, string, Atencion['estado'], number]> = [
    ['Pediatría', 'Dr. M. Peña', 'confirmada', 20],
    ['Pediatría', 'Dra. S. Ortiz', 'confirmada', 25],
    ['Ginecología', 'Dra. C. Rivas', 'programada', 30],
    ['Pediatría', 'Dr. M. Peña', 'pendiente', 20],
    ['Medicina general', 'Dr. J. León', 'confirmada', 15],
  ];
  const surPrev: Array<[string, string, Atencion['estado'], number]> = [
    ['Pediatría', 'Dr. M. Peña', 'confirmada', 20],
    ['Pediatría', 'Dra. S. Ortiz', 'confirmada', 20],
    ['Pediatría', 'Dr. M. Peña', 'confirmada', 25],
    ['Ginecología', 'Dra. C. Rivas', 'confirmada', 30],
    ['Medicina general', 'Dr. J. León', 'cancelada', 15],
    ['Pediatría', 'Dra. S. Ortiz', 'programada', 20],
    ['Medicina general', 'Dr. J. León', 'confirmada', 15],
  ];

  return {
    norte: [
      ...buildMonth('norte', year, month, 'n-cur', norteCurrent),
      ...buildMonth('norte', prevYear, prev, 'n-prev', nortePrev),
    ],
    sur: [
      ...buildMonth('sur', year, month, 's-cur', surCurrent),
      ...buildMonth('sur', prevYear, prev, 's-prev', surPrev),
    ],
  };
}

export function filterAtenciones(
  rows: Atencion[],
  from?: string,
  to?: string,
): Atencion[] {
  return rows.filter((row) => {
    if (from && row.fecha < from) return false;
    if (to && row.fecha > to) return false;
    return true;
  });
}
