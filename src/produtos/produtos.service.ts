import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class ProdutosService {
  constructor(private prisma: PrismaService) {}

  async findAll() {
    return this.prisma.produto.findMany();
  }

  async findOne(id: string) {
    return this.prisma.produto.findUnique({ where: { id } });
  }

  async create(dados: {
    nome: string;
    descricao: string;
    preco: number;
    precoPromocional?: number;
    imagem: string;
    categoria: string;
    estoque: number;
    avaliacao?: number;
  }) {
    return this.prisma.produto.create({ data: dados });
  }
}