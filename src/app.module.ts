import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PrismaModule } from './prisma/prisma.module';
import { ProdutosModule } from './produtos/produtos.module';
import { PedidosModule } from './pedidos/pedidos.module';
import { PagamentosModule } from './pagamentos/pagamentos.module';
import { AuthModule } from './auth/auth.module';

@Module({
  imports: [PrismaModule, ProdutosModule, PedidosModule, PagamentosModule, AuthModule],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
