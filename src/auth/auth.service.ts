import {
    ConflictException,
    Injectable,
    UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';

interface RegisterInput {
  nome: string;
  email: string;
  senha: string;
  telefone: string;
}

interface LoginInput {
  email: string;
  senha: string;
}

@Injectable()
export class AuthService {
  constructor(
    private prisma: PrismaService,
    private jwtService: JwtService,
  ) {}

  async register(dados: RegisterInput) {
    const usuarioExistente = await this.prisma.user.findUnique({
      where: { email: dados.email },
    });

    if (usuarioExistente) {
      throw new ConflictException('Este e-mail já está cadastrado.');
    }

    const senhaHash = await bcrypt.hash(dados.senha, 10);

    const usuario = await this.prisma.user.create({
      data: {
        nome: dados.nome,
        email: dados.email,
        senha: senhaHash,
        telefone: dados.telefone,
      },
    });

    return this.gerarToken(usuario.id, usuario.email, usuario.nome);
  }

  async login(dados: LoginInput) {
    const usuario = await this.prisma.user.findUnique({
      where: { email: dados.email },
    });

    if (!usuario) {
      throw new UnauthorizedException('E-mail ou senha inválidos.');
    }

    const senhaCorreta = await bcrypt.compare(dados.senha, usuario.senha);

    if (!senhaCorreta) {
      throw new UnauthorizedException('E-mail ou senha inválidos.');
    }

    return this.gerarToken(usuario.id, usuario.email, usuario.nome);
  }

  private gerarToken(id: string, email: string, nome: string) {
    const payload = { sub: id, email, nome };
    return {
      access_token: this.jwtService.sign(payload),
      usuario: { id, email, nome },
    };
  }
}
