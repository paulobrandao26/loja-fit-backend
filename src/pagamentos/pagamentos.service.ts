import { BadRequestException, Injectable } from '@nestjs/common';
import Stripe from 'stripe';
import { PrismaService } from '../prisma/prisma.service';

interface ItemCheckout {
  produtoId: string;
  quantidade: number;
}

@Injectable()
export class PagamentosService {
  private stripe: Stripe;

  constructor(private readonly prisma: PrismaService) {
    this.stripe = new Stripe(process.env.STRIPE_SECRET_KEY as string);
  }

  async criarSessaoCheckout(itens: ItemCheckout[], pedidoId: string) {
    if (!itens || itens.length === 0) {
      throw new BadRequestException('Nenhum item informado');
    }

    // Busca os produtos reais no banco, ignorando qualquer preço vindo do frontend
    const produtoIds = itens.map((item) => item.produtoId);
    const produtos = await this.prisma.produto.findMany({
      where: { id: { in: produtoIds } },
    });

    const lineItems = itens.map((item) => {
      const produto = produtos.find((p) => p.id === item.produtoId);

      if (!produto) {
        throw new BadRequestException(
          `Produto ${item.produtoId} não encontrado`,
        );
      }

      const precoReal = produto.precoPromocional ?? produto.preco;

      return {
        price_data: {
          currency: 'brl',
          product_data: { name: produto.nome },
          unit_amount: Math.round(precoReal * 100), // Stripe trabalha em centavos
        },
        quantity: item.quantidade,
      };
    });

    const session = await this.stripe.checkout.sessions.create({
      mode: 'payment',
      payment_method_types: ['card'],
      line_items: lineItems,
      success_url: `https://site-loja-fit-da-i2ideias.vercel.app/pedido-confirmado?pedidoId=${pedidoId}`,
      cancel_url: `https://site-loja-fit-da-i2ideias.vercel.app/checkout`,
    });

    return { url: session.url };
  }
}
