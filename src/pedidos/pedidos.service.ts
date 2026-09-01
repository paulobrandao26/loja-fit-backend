import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

interface ItemPedidoInput {
  produtoId: string;
  nomeProduto: string;
  precoUnitario: number;
  quantidade: number;
}

interface CriarPedidoInput {
  nomeCliente: string;
  emailCliente: string;
  cep: string;
  rua: string;
  numero: string;
  bairro: string;
  cidade: string;
  estado: string;
  total: number;
  itens: ItemPedidoInput[];
}

@Injectable()
export class PedidosService {
  constructor(private prisma: PrismaService) {}

  async create(dados: CriarPedidoInput) {
    return this.prisma.pedido.create({
      data: {
        nomeCliente: dados.nomeCliente,
        emailCliente: dados.emailCliente,
        cep: dados.cep,
        rua: dados.rua,
        numero: dados.numero,
        bairro: dados.bairro,
        cidade: dados.cidade,
        estado: dados.estado,
        total: dados.total,
        itens: {
          create: dados.itens.map((item) => ({
            produtoId: item.produtoId,
            nomeProduto: item.nomeProduto,
            precoUnitario: item.precoUnitario,
            quantidade: item.quantidade,
          })),
        },
      },
      include: { itens: true },
    });
  }

  async findAll() {
    return this.prisma.pedido.findMany({ include: { itens: true } });
  }

  async findOne(id: string) {
    return this.prisma.pedido.findUnique({
      where: { id },
      include: { itens: true },
    });
  }
}
