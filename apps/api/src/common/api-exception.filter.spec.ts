import { BadRequestException, InternalServerErrorException, Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { ApiExceptionFilter } from './api-exception.filter.js';

function host() {
  const response = { status: vi.fn().mockReturnThis(), json: vi.fn() };
  const execution = { switchToHttp: () => ({ getResponse: () => response }) };
  return { response, execution };
}

describe('ApiExceptionFilter', () => {
  it('devuelve código y mensaje declarados en una excepción de negocio', () => {
    // ARRANGE
    const filter = new ApiExceptionFilter();
    const { response, execution } = host();

    // ACT
    filter.catch(new BadRequestException({ codigo: 'CAMPO_INVALIDO', mensaje: 'Revisa el dato.' }), execution as never);

    // ASSERT
    expect(response.status).toHaveBeenCalledWith(400);
    expect(response.json).toHaveBeenCalledWith({ codigo: 'CAMPO_INVALIDO', mensaje: 'Revisa el dato.' });
  });

  it('normaliza errores HTTP con texto, errores de validación y estado sin código específico', () => {
    // ARRANGE
    const filter = new ApiExceptionFilter();
    const textError = host();
    const validationError = host();
    const unknownStatus = host();

    // ACT
    filter.catch(new BadRequestException('Solicitud inválida'), textError.execution as never);
    filter.catch(new BadRequestException({ message: ['titulo debe ser texto', 'cupo debe ser positivo'] }), validationError.execution as never);
    filter.catch(new InternalServerErrorException('fallo temporal'), unknownStatus.execution as never);

    // ASSERT
    expect(textError.response.json).toHaveBeenCalledWith({ codigo: 'DATOS_INVALIDOS', mensaje: 'Solicitud inválida' });
    expect(validationError.response.json).toHaveBeenCalledWith({
      codigo: 'DATOS_INVALIDOS', mensaje: 'Los datos enviados no son válidos.', errores: ['titulo debe ser texto', 'cupo debe ser positivo'],
    });
    expect(unknownStatus.response.json).toHaveBeenCalledWith({ codigo: 'ERROR_INTERNO', mensaje: 'fallo temporal' });
  });

  it('oculta detalles de errores no controlados, devuelve 500 y registra el error', () => {
    // ARRANGE
    const filter = new ApiExceptionFilter();
    const { response, execution } = host();
    const logger = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const unexpected = new Error('secret database details');

    // ACT
    filter.catch(unexpected, execution as never);

    // ASSERT
    expect(response.status).toHaveBeenCalledWith(500);
    expect(response.json).toHaveBeenCalledWith({ codigo: 'ERROR_INTERNO', mensaje: 'Ocurrió un error interno.' });
    expect(logger).toHaveBeenCalledWith('Error no controlado al procesar la solicitud', unexpected);
    logger.mockRestore();
  });
});
