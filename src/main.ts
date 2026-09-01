import { NestFactory } from '@nestjs/core';
import 'dotenv/config';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableCors({
    origin: 'https://site-loja-fit-da-i2ideias.vercel.app',
  });
  await app.listen(process.env.PORT ?? 3000);
}
bootstrap();
