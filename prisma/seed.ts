import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import 'dotenv/config';

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

async function main() {
  await prisma.produto.deleteMany();

  await prisma.produto.createMany({
    data: [
      {
        nome: 'Whey Protein Concentrado 900g',
        descricao:
          'Proteína de alta qualidade para ganho de massa muscular, sabor chocolate.',
        preco: 189.9,
        precoPromocional: 159.9,
        imagem: 'https://placehold.co/400x400/e5e5e5/666?text=Whey+Protein',
        categoria: 'suplementos',
        estoque: 42,
        avaliacao: 4.8,
      },
      {
        nome: 'Creatina Monohidratada 300g',
        descricao:
          'Aumenta força e performance nos treinos de alta intensidade.',
        preco: 89.9,
        imagem: 'https://placehold.co/400x400/e5e5e5/666?text=Creatina',
        categoria: 'suplementos',
        estoque: 30,
        avaliacao: 4.9,
      },
      {
        nome: 'Kit de Elásticos de Resistência',
        descricao:
          'Set com 5 elásticos de diferentes intensidades para treino funcional.',
        preco: 79.9,
        precoPromocional: 59.9,
        imagem: 'https://placehold.co/400x400/e5e5e5/666?text=Elasticos',
        categoria: 'acessorios',
        estoque: 15,
        avaliacao: 4.5,
      },
      {
        nome: 'Camiseta Dry Fit Performance',
        descricao: 'Tecido leve e respirável, ideal para treinos intensos.',
        preco: 69.9,
        imagem: 'https://placehold.co/400x400/e5e5e5/666?text=Camiseta',
        categoria: 'vestuario',
        estoque: 60,
        avaliacao: 4.6,
      },
      {
        nome: 'Coqueteleira 600ml',
        descricao: 'Com misturador de aço inox, sem vazamentos.',
        preco: 34.9,
        imagem: 'https://placehold.co/400x400/e5e5e5/666?text=Coqueteleira',
        categoria: 'acessorios',
        estoque: 80,
        avaliacao: 4.7,
      },
      {
        nome: 'Tênis de Treino Fitness',
        descricao:
          'Solado com amortecimento reforçado para treinos de alta intensidade.',
        preco: 349.9,
        precoPromocional: 299.9,
        imagem: 'https://placehold.co/400x400/e5e5e5/666?text=Tenis',
        categoria: 'vestuario',
        estoque: 25,
        avaliacao: 4.9,
      },
    ],
  });

  console.log('Seed concluído: 6 produtos inseridos.');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
