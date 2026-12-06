jest.mock('@nestjs/typeorm', () => ({
  InjectRepository: () => () => undefined,
}));

import { ConflictException } from '@nestjs/common';
import type { EntityManager, Repository } from 'typeorm';
import { EstadoReserva } from '../common/enums/estado-reserva.enum';
import { Usuario } from '../usuarios/entities/usuario.entity';
import { CreateReservaDto } from './dto/create-reserva.dto';
import { Reserva } from './entities/reserva.entity';
import { ReservasService } from './reservas.service';
import { UsuariosService } from '../usuarios/usuarios.service';

describe('ReservasService', () => {
  const evento = { id: 1, activo: true, cupos: 10 };
  const usuario = { id: 2 } as Usuario;
  const reservaActiva = { id: 3, estado: EstadoReserva.CONFIRMADA };

  let service: ReservasService;
  let manager: {
    findOne: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
  };
  let usuariosService: { findOne: jest.Mock };

  beforeEach(() => {
    manager = {
      findOne: jest.fn(),
      create: jest.fn((_entity, values) => values),
      save: jest.fn(async (entity) => entity),
    };
    usuariosService = { findOne: jest.fn().mockResolvedValue(usuario) };

    const repository = {
      manager: {
        transaction: jest.fn(
          (operation: (transactionManager: EntityManager) => Promise<unknown>) =>
            operation(manager as unknown as EntityManager),
        ),
      },
    } as unknown as Repository<Reserva>;

    service = new ReservasService(
      repository,
      usuariosService as unknown as UsuariosService,
    );
  });

  it('rejects a second active reservation for the same user and event', async () => {
    manager.findOne
      .mockResolvedValueOnce(evento)
      .mockResolvedValueOnce(reservaActiva);

    await expect(
      service.create({ eventoId: 1 } as CreateReservaDto, usuario.id),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(manager.save).not.toHaveBeenCalled();
  });

  it('allows booking again after the previous reservation was cancelled', async () => {
    manager.findOne.mockResolvedValueOnce(evento).mockResolvedValueOnce(null);

    const reserva = await service.create(
      { eventoId: 1, cantidadPersonas: 2 },
      usuario.id,
    );

    expect(evento.cupos).toBe(8);
    expect(reserva.estado).toBe(EstadoReserva.CONFIRMADA);
    expect(manager.save).toHaveBeenCalledTimes(2);
  });
});
