import { Body, Controller, Post } from '@nestjs/common';
import { AuthService } from './auth.service';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  register(
    @Body()
    dados: {
      nome: string;
      email: string;
      senha: string;
      telefone: string;
    },
  ) {
    return this.authService.register(dados);
  }

  @Post('login')
  login(@Body() dados: { email: string; senha: string }) {
    return this.authService.login(dados);
  }
}
