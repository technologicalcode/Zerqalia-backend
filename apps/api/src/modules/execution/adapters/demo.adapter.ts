import { atencionesFor, filterAtenciones } from '../../demo/demo-data';

export class DemoRestAdapter {
  async execute(input: {
    baseUrl: string;
    path: string;
    args: Record<string, unknown>;
  }): Promise<{ payload: unknown; rowCount: number }> {
    const clinic = input.baseUrl.includes('sur') ? 'sur' : 'norte';
    const data = atencionesFor();
    const rows = filterAtenciones(
      data[clinic],
      typeof input.args.from === 'string' ? input.args.from : undefined,
      typeof input.args.to === 'string' ? input.args.to : undefined,
    );
    return {
      payload: {
        demo: true,
        fuente: clinic === 'norte' ? 'Clínica Norte (demostración)' : 'Clínica Sur (demostración)',
        items: rows,
      },
      rowCount: rows.length,
    };
  }
}
