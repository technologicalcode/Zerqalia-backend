import { validateArguments } from './argument-validator';
import { AppError } from '../../common/errors/app-error';

const schema = {
  type: 'object',
  additionalProperties: false,
  required: ['from', 'to'],
  properties: {
    from: { type: 'string', format: 'date' },
    to: { type: 'string', format: 'date' },
  },
};

describe('validateArguments', () => {
  it('acepta fechas ISO', () => {
    const args = validateArguments(schema, { from: '2026-10-01', to: '2026-10-31' });
    expect(args.from).toBe('2026-10-01');
  });

  it('rechaza campos extra y SQL', () => {
    expect(() => validateArguments(schema, { from: '2026-10-01', to: '2026-10-31', extra: 1 })).toThrow(
      AppError,
    );
    expect(() =>
      validateArguments(schema, { from: '2026-10-01', to: 'select * from users' }),
    ).toThrow(AppError);
  });
});
