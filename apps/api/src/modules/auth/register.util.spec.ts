import { normalizeRegisterInput } from './register.util';
import { RegisterDto } from './auth.dto';

describe('normalizeRegisterInput', () => {
  it('acepta el contrato anidado de onboarding', () => {
    const dto = {
      company: {
        name: '  Clínica Sur  ',
        countryCode: 'pe',
        timezone: 'America/Lima',
        industry: 'salud',
      },
      admin: {
        name: 'Ada Lovelace',
        email: 'Ada@Example.com',
        password: 'demo1234x',
        acceptTerms: true,
      },
    } as RegisterDto;
    const result = normalizeRegisterInput(dto, 8);
    expect(result.email).toBe('ada@example.com');
    expect(result.organizationName).toBe('Clínica Sur');
    expect(result.countryCode).toBe('PE');
    expect(result.acceptTerms).toBe(true);
  });

  it('acepta el contrato plano existente', () => {
    const result = normalizeRegisterInput(
      {
        name: 'Ada',
        email: 'ada@test.zerqalia.app',
        password: 'demo1234x',
        organizationName: 'Org A',
      } as RegisterDto,
      8,
    );
    expect(result.countryCode).toBe('PE');
    expect(result.timezone).toBe('America/Lima');
    expect(result.termsImplied).toBe(true);
  });

  it('rechaza correo inválido y RUC mal formado', () => {
    expect(() =>
      normalizeRegisterInput(
        { name: 'Ada', email: 'no-es-correo', password: 'demo1234x', organizationName: 'Org' } as RegisterDto,
        8,
      ),
    ).toThrow(/correo/);
    expect(() =>
      normalizeRegisterInput(
        {
          name: 'Ada',
          email: 'ada@test.zerqalia.app',
          password: 'demo1234x',
          organizationName: 'Org',
          taxId: '??',
        } as RegisterDto,
        8,
      ),
    ).toThrow(/fiscal/);
  });
});
