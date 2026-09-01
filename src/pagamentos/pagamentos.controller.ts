import { Body, Controller, Post } from '@nestjs/common';
import { PagamentosService } from './pagamentos.service';

interface ItemCheckoutDto {
  produtoId: string;
  quantidade: number;
}

@Controller('pagamentos')
export class PagamentosController {
  constructor(private readonly pagamentosService: PagamentosService) {}

  @Post('criar-sessao')
  criarSessao(@Body() dados: { itens: ItemCheckoutDto[]; pedidoId: string }) {
    return this.pagamentosService.criarSessaoCheckout(
      dados.itens,
      dados.pedidoId,
    );
  }
}
