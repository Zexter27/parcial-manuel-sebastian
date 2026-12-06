import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { EstadoReserva } from '../common/enums/estado-reserva.enum';
import { Rol } from '../common/enums/rol.enum';
import type { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { Evento } from '../eventos/entities/evento.entity';
import { UsuariosService } from '../usuarios/usuarios.service';
import { CreateReservaDto } from './dto/create-reserva.dto';
import { Reserva } from './entities/reserva.entity';

@Injectable()
export class ReservasService {
  constructor(
    @InjectRepository(Reserva)
    private readonly reservaRepository: Repository<Reserva>,
    private readonly usuariosService: UsuariosService,
  ) {}

  async create(
    createReservaDto: CreateReservaDto,
    usuarioId: number,
  ): Promise<Reserva> {
    const cantidadPersonas = createReservaDto.cantidadPersonas ?? 1;
    const usuario = await this.usuariosService.findOne(usuarioId);
    const codigo = `RES-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

    return this.reservaRepository.manager.transaction(async (manager) => {
      const evento = await manager.findOne(Evento, {
        where: { id: createReservaDto.eventoId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!evento) {
        throw new NotFoundException(
          `Evento con ID ${createReservaDto.eventoId} no encontrado`,
        );
      }

      if (!evento.activo) {
        throw new BadRequestException(
          'El evento no está disponible para reservas',
        );
      }

      const reservaActiva = await manager.findOne(Reserva, {
        where: {
          usuario: { id: usuarioId },
          evento: { id: evento.id },
          estado: EstadoReserva.CONFIRMADA,
        },
      });

      if (reservaActiva) {
        throw new ConflictException(
          'Ya tienes una reserva activa para este evento',
        );
      }

      if (evento.cupos < cantidadPersonas) {
        throw new BadRequestException(
          `No hay suficientes cupos disponibles. Cupos restantes: ${evento.cupos}`,
        );
      }

      evento.cupos -= cantidadPersonas;
      const reserva = manager.create(Reserva, {
        codigo,
        cantidadPersonas,
        estado: EstadoReserva.CONFIRMADA,
        evento,
        usuario,
      });

      await manager.save(evento);
      return manager.save(reserva);
    });
  }

  async findAll(): Promise<Reserva[]> {
    return this.reservaRepository.find({
      relations: { usuario: true, evento: true },
      order: { id: 'DESC' },
    });
  }

  async cancelar(
    id: number,
    user: AuthenticatedUser,
  ): Promise<Reserva> {
    const reservaInicial = await this.reservaRepository.findOne({
      where: { id },
      relations: { evento: true },
    });

    if (!reservaInicial) {
      throw new NotFoundException(`Reserva con ID ${id} no encontrada`);
    }

    return this.reservaRepository.manager.transaction(async (manager) => {
      const evento = await manager.findOne(Evento, {
        where: { id: reservaInicial.evento.id },
        lock: { mode: 'pessimistic_write' },
      });

      if (!evento) {
        throw new NotFoundException(
          `Evento con ID ${reservaInicial.evento.id} no encontrado`,
        );
      }

      const reserva = await manager.findOne(Reserva, {
        where: { id },
        relations: { usuario: true },
        lock: { mode: 'pessimistic_write' },
      });

      if (!reserva) {
        throw new NotFoundException(`Reserva con ID ${id} no encontrada`);
      }

      if (user.rol !== Rol.ADMIN && reserva.usuario.id !== user.id) {
        throw new ForbiddenException(
          'Solo el propietario de la reserva o un administrador puede cancelarla',
        );
      }

      if (reserva.estado === EstadoReserva.CANCELADA) {
        throw new BadRequestException('La reserva ya fue cancelada');
      }

      reserva.estado = EstadoReserva.CANCELADA;
      reserva.evento = evento;
      evento.cupos += reserva.cantidadPersonas;

      await manager.save(evento);
      return manager.save(reserva);
    });
  }
}
