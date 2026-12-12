import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { responderChat, type ProdutoCatalogo } from './chat';
import { calcularFrete, consultarCep } from './frete';
import { validarAssinaturaStripe } from './stripe';
import conhecimentoLoja from './conhecimento-loja.md';

declare global {
	interface Env {
		SUPABASE_URL: string;
		SUPABASE_PUBLISHABLE_KEY: string;
		STRIPE_SECRET_KEY: string;
		STRIPE_WEBHOOK_SECRET: string;
		GROQ_API_KEY: string;
		GROQ_MODEL?: string;
		CHAT_LIMITE?: RateLimit;
	}
}

interface SupabaseUser {
	id?: string;
	email?: string;
	user_metadata?: Record<string, unknown>;
}

interface SupabaseAuthData {
	access_token?: string;
	user?: SupabaseUser;
	msg?: string;
	message?: string;
	error_description?: string;
}

interface ItemPedidoEntrada {
	produtoId: string;
	quantidade: number;
}

interface CriarPedidoEntrada {
	nomeCliente: string;
	emailCliente: string;
	cep: string;
	rua: string;
	numero: string;
	bairro: string;
	cidade: string;
	estado: string;
	itens: ItemPedidoEntrada[];
}

interface StripeSessionData {
	url?: string;
	error?: { message?: string };
}

const ORIGENS_PERMITIDAS = ['https://site-loja-fit-da-i2ideias.vercel.app', 'http://localhost:5173'];

function adicionarCors(response: Response, origin: string | null): Response {
	const headers = new Headers(response.headers);

	// Aceita também qualquer porta do localhost (dev local)
	const origemLocal = origin !== null && /^http:\/\/localhost:\d+$/.test(origin);
	if (origin && (ORIGENS_PERMITIDAS.includes(origin) || origemLocal)) {
		headers.set('Access-Control-Allow-Origin', origin);
		headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
		headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
		headers.set('Vary', 'Origin');
	}

	return new Response(response.body, {
		status: response.status,
		statusText: response.statusText,
		headers,
	});
}

async function chamarSupabaseAuth(
	env: Env,
	endpoint: string,
	dados: unknown,
): Promise<{ resposta: Response; resultado: SupabaseAuthData }> {
	const resposta = await fetch(`${env.SUPABASE_URL}/auth/v1/${endpoint}`, {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
			apikey: env.SUPABASE_PUBLISHABLE_KEY,
		},
		body: JSON.stringify(dados),
	});

	const resultado = (await resposta.json().catch(() => ({}))) as SupabaseAuthData;
	return { resposta, resultado };
}

function criarPrisma(env: Env): PrismaClient {
	return new PrismaClient({
		adapter: new PrismaPg({
			connectionString: env.HYPERDRIVE.connectionString,
		}),
	});
}

// 10 chamadas por minuto por IP em cada rota (protege o Groq, o ViaCEP e o banco).
async function passouDoLimite(request: Request, env: Env, rota: string): Promise<boolean> {
	if (!env.CHAT_LIMITE) return false;
	const ip = request.headers.get('CF-Connecting-IP') ?? 'desconhecido';
	const { success } = await env.CHAT_LIMITE.limit({ key: `${rota}:${ip}` });
	return !success;
}

const MUITOS_PEDIDOS = () => Response.json({ message: 'Muitas tentativas seguidas. Espere um minuto e tente de novo.' }, { status: 429 });

async function processarRequisicao(request: Request, env: Env): Promise<Response> {
	const { pathname } = new URL(request.url);
	const metodo = request.method;

	if (metodo === 'GET' && pathname === '/api/health') {
		return Response.json({ status: 'ok', service: 'loja-fit-api' });
	}

	if (metodo === 'POST' && pathname === '/chat') {
		// Protege a cota grátis do Groq: corpo pequeno e no máximo 10 mensagens por minuto por IP.
		if (Number(request.headers.get('Content-Length') ?? 0) > 20_000) {
			return Response.json({ message: 'Mensagem grande demais.' }, { status: 413 });
		}
		if (await passouDoLimite(request, env, 'chat')) {
			return Response.json({ message: 'Muitas mensagens seguidas. Espere um minuto e tente de novo.' }, { status: 429 });
		}

		return responderChat(request, env, {
			conhecimento: conhecimentoLoja,
			carregarProdutos: async (): Promise<ProdutoCatalogo[]> => {
				const prismaChat = criarPrisma(env);
				try {
					return await prismaChat.produto.findMany({
						select: { id: true, nome: true, descricao: true, preco: true, precoPromocional: true, categoria: true, estoque: true },
					});
				} finally {
					await prismaChat.$disconnect();
				}
			},
		});
	}

	if (metodo === 'POST' && pathname === '/auth/register') {
		const dados = (await request.json().catch(() => null)) as {
			nome?: string;
			email?: string;
			senha?: string;
			telefone?: string;
		} | null;

		if (!dados?.nome || !dados.email || !dados.senha) {
			return Response.json({ message: 'Nome, e-mail e senha são obrigatórios.' }, { status: 400 });
		}

		try {
			const { resposta, resultado } = await chamarSupabaseAuth(env, 'signup', {
				email: dados.email,
				password: dados.senha,
				data: { nome: dados.nome, telefone: dados.telefone ?? '' },
			});

			if (!resposta.ok) {
				return Response.json(
					{
						message: resultado.msg ?? resultado.message ?? resultado.error_description ?? 'Não foi possível criar a conta.',
					},
					{ status: resposta.status },
				);
			}

			if (!resultado.access_token || !resultado.user?.id) {
				return Response.json({ message: 'Conta criada. Confirme seu e-mail e depois faça login.' }, { status: 409 });
			}

			const nomeSalvo = resultado.user.user_metadata?.nome;
			const nome = typeof nomeSalvo === 'string' ? nomeSalvo : dados.nome;

			return Response.json({
				access_token: resultado.access_token,
				usuario: {
					id: resultado.user.id,
					email: resultado.user.email ?? dados.email,
					nome,
				},
			});
		} catch (erro) {
			console.error('Erro no cadastro com Supabase:', erro);
			return Response.json({ message: 'Não foi possível conectar ao serviço de autenticação.' }, { status: 502 });
		}
	}

	if (metodo === 'POST' && pathname === '/auth/resend-confirmation') {
		const dados = (await request.json().catch(() => null)) as { email?: string } | null;

		if (!dados?.email) {
			return Response.json({ message: 'E-mail é obrigatório.' }, { status: 400 });
		}

		try {
			const { resposta, resultado } = await chamarSupabaseAuth(env, 'resend', {
				type: 'signup',
				email: dados.email,
			});

			if (!resposta.ok) {
				return Response.json(
					{
						message: resultado.msg ?? resultado.message ?? 'Não foi possível reenviar o e-mail.',
					},
					{ status: resposta.status },
				);
			}

			return Response.json({ message: 'Novo e-mail de confirmação solicitado.' });
		} catch (erro) {
			console.error('Erro ao reenviar confirmação:', erro);
			return Response.json({ message: 'Não foi possível conectar ao serviço de autenticação.' }, { status: 502 });
		}
	}

	if (metodo === 'POST' && pathname === '/auth/login') {
		const dados = (await request.json().catch(() => null)) as {
			email?: string;
			senha?: string;
		} | null;

		if (!dados?.email || !dados.senha) {
			return Response.json({ message: 'E-mail e senha são obrigatórios.' }, { status: 400 });
		}

		try {
			const { resposta, resultado } = await chamarSupabaseAuth(env, 'token?grant_type=password', {
				email: dados.email,
				password: dados.senha,
			});

			if (!resposta.ok || !resultado.access_token || !resultado.user?.id) {
				return Response.json({ message: 'E-mail ou senha inválidos.' }, { status: 401 });
			}

			const nomeSalvo = resultado.user.user_metadata?.nome;
			const nome = typeof nomeSalvo === 'string' ? nomeSalvo : (resultado.user.email ?? dados.email);

			return Response.json({
				access_token: resultado.access_token,
				usuario: {
					id: resultado.user.id,
					email: resultado.user.email ?? dados.email,
					nome,
				},
			});
		} catch (erro) {
			console.error('Erro no login com Supabase:', erro);
			return Response.json({ message: 'Não foi possível conectar ao serviço de autenticação.' }, { status: 502 });
		}
	}

	if (metodo === 'GET' && pathname === '/frete') {
		if (await passouDoLimite(request, env, 'frete')) return MUITOS_PEDIDOS();
		const parametros = new URL(request.url).searchParams;
		const valor = Number(parametros.get('valor'));
		try {
			const endereco = await consultarCep(parametros.get('cep') ?? '');
			const frete = endereco && calcularFrete(endereco.uf, Number.isFinite(valor) ? valor : undefined);
			if (!endereco || !frete) return Response.json({ message: 'CEP não encontrado.' }, { status: 404 });
			return Response.json({ ...endereco, ...frete });
		} catch (erro) {
			console.error('Erro ao consultar o ViaCEP:', erro);
			return Response.json({ message: 'Não deu para calcular o frete agora.' }, { status: 502 });
		}
	}

	const rotaListaProdutos = pathname === '/produtos' || pathname === '/api/produtos';
	const produtoId = pathname.match(/^\/(?:api\/)?produtos\/([^/]+)$/);

	const rotaDbCheck = metodo === 'GET' && pathname === '/api/db-check';
	if (metodo === 'POST' && pathname === '/stripe/webhook') {
		const corpo = await request.text();
		const assinatura = request.headers.get('Stripe-Signature');

		const assinaturaValida = await validarAssinaturaStripe(corpo, assinatura, env.STRIPE_WEBHOOK_SECRET);

		if (!assinaturaValida) {
			return Response.json({ message: 'Assinatura Stripe inválida.' }, { status: 400 });
		}

		let evento: {
			type?: string;
			data?: {
				object?: {
					client_reference_id?: string | null;
					payment_status?: string;
				};
			};
		};

		try {
			evento = JSON.parse(corpo) as typeof evento;
		} catch {
			return Response.json({ message: 'Evento inválido.' }, { status: 400 });
		}

		if (evento.type !== 'checkout.session.completed' && evento.type !== 'checkout.session.async_payment_succeeded') {
			return Response.json({ received: true });
		}

		const sessao = evento.data?.object;

		if (sessao?.payment_status !== 'paid' || !sessao.client_reference_id) {
			return Response.json({ received: true });
		}

		const prismaWebhook = criarPrisma(env);

		try {
			const pedido = await prismaWebhook.pedido.findUnique({
				where: { id: sessao.client_reference_id },
				select: { id: true, status: true },
			});

			if (!pedido) {
				console.error('Pedido da sessão Stripe não encontrado.');
				return Response.json({ message: 'Pedido não encontrado.' }, { status: 500 });
			}

			if (pedido.status !== 'pago') {
				await prismaWebhook.pedido.update({
					where: { id: pedido.id },
					data: { status: 'pago' },
				});
			}

			return Response.json({ received: true });
		} catch (erro) {
			console.error('Erro ao atualizar pedido pelo webhook:', erro);
			return Response.json({ message: 'Erro ao atualizar pedido.' }, { status: 500 });
		} finally {
			await prismaWebhook.$disconnect();
		}
	}
	const rotaProduto = metodo === 'GET' && (rotaListaProdutos || produtoId !== null);
	const rotaCriarPedido = metodo === 'POST' && pathname === '/pedidos';
	const rotaCriarSessao = metodo === 'POST' && pathname === '/pagamentos/criar-sessao';

	if (!rotaDbCheck && !rotaProduto && !rotaCriarPedido && !rotaCriarSessao) {
		return Response.json({ message: 'Rota não encontrada.' }, { status: 404 });
	}

	const prisma = criarPrisma(env);

	try {
		if (rotaDbCheck) {
			const resultado = await prisma.$queryRaw<Array<{ database: string }>>`
				SELECT current_database() AS database
			`;

			return Response.json({
				status: 'ok',
				database: resultado[0].database,
			});
		}

		if (rotaListaProdutos && metodo === 'GET') {
			return Response.json(await prisma.produto.findMany());
		}

		if (produtoId && metodo === 'GET') {
			const id = decodeURIComponent(produtoId[1]);
			const produto = await prisma.produto.findUnique({ where: { id } });

			if (!produto) {
				return Response.json({ message: 'Produto não encontrado.' }, { status: 404 });
			}

			return Response.json(produto);
		}

		if (rotaCriarPedido) {
			if (await passouDoLimite(request, env, 'pedidos')) return MUITOS_PEDIDOS();
			const dados = (await request.json().catch(() => null)) as CriarPedidoEntrada | null;

			if (
				typeof dados?.cep !== 'string' ||
				dados.cep.replace(/\D/g, '').length !== 8 ||
				!dados?.nomeCliente ||
				!dados.emailCliente ||
				!dados.cep ||
				!dados.rua ||
				!dados.numero ||
				!dados.bairro ||
				!dados.cidade ||
				!dados.estado ||
				!Array.isArray(dados.itens) ||
				dados.itens.length === 0
			) {
				return Response.json({ message: 'Dados do pedido incompletos.' }, { status: 400 });
			}

			const itensValidos = dados.itens.every(
				(item) =>
					typeof item.produtoId === 'string' && item.produtoId.length > 0 && Number.isInteger(item.quantidade) && item.quantidade > 0 && item.quantidade <= 99,
			);

			if (!itensValidos) {
				return Response.json({ message: 'Os itens do pedido são inválidos.' }, { status: 400 });
			}

			const idsProdutos = [...new Set(dados.itens.map((item) => item.produtoId))];
			const produtos = await prisma.produto.findMany({
				where: { id: { in: idsProdutos } },
			});

			if (produtos.length !== idsProdutos.length) {
				return Response.json({ message: 'Um ou mais produtos não foram encontrados.' }, { status: 400 });
			}

			const precoDe = (id: string) => {
				const produto = produtos.find((p) => p.id === id)!;
				return { produto, preco: produto.precoPromocional ?? produto.preco };
			};
			const subtotal = dados.itens.reduce((soma, item) => soma + precoDe(item.produtoId).preco * item.quantidade, 0);

			// O estado vem do ViaCEP, não do formulário: é ele que define o frete cobrado.
			let endereco: Awaited<ReturnType<typeof consultarCep>>;
			try {
				endereco = await consultarCep(dados.cep);
			} catch (erro) {
				console.error('Erro ao consultar o ViaCEP:', erro);
				return Response.json({ message: 'Não deu para calcular o frete agora. Tente de novo.' }, { status: 502 });
			}
			const frete = endereco && calcularFrete(endereco.uf, subtotal);
			if (!endereco || !frete) {
				return Response.json({ message: 'CEP não encontrado.' }, { status: 400 });
			}

			const pedido = await prisma.pedido.create({
				data: {
					nomeCliente: dados.nomeCliente,
					emailCliente: dados.emailCliente,
					cep: dados.cep.replace(/\D/g, ''),
					rua: dados.rua,
					numero: dados.numero,
					bairro: dados.bairro,
					cidade: dados.cidade,
					estado: endereco.uf,
					total: Math.round((subtotal + frete.valor) * 100) / 100,
					itens: {
						create: dados.itens.map((item) => {
							const { produto, preco } = precoDe(item.produtoId);
							return { produtoId: produto.id, nomeProduto: produto.nome, precoUnitario: preco, quantidade: item.quantidade };
						}),
					},
				},
				include: { itens: true },
			});

			return Response.json({ ...pedido, frete }, { status: 201 });
		}

		if (rotaCriarSessao) {
			if (!env.STRIPE_SECRET_KEY) {
				return Response.json({ message: 'A chave de teste da Stripe não está configurada no Worker.' }, { status: 500 });
			}

			const dados = (await request.json().catch(() => null)) as { pedidoId?: string } | null;

			if (!dados?.pedidoId) {
				return Response.json({ message: 'O ID do pedido é obrigatório.' }, { status: 400 });
			}

			const pedido = await prisma.pedido.findUnique({
				where: { id: dados.pedidoId },
				include: { itens: true },
			});

			if (!pedido || pedido.itens.length === 0) {
				return Response.json({ message: 'Pedido não encontrado ou sem itens.' }, { status: 404 });
			}
			if (pedido.status === 'pago') {
				return Response.json({ message: 'Este pedido já foi pago.' }, { status: 409 });
			}

			const parametros = new URLSearchParams();
			parametros.set('mode', 'payment');
			parametros.set('client_reference_id', pedido.id);
			parametros.set(
				'success_url',
				`https://site-loja-fit-da-i2ideias.vercel.app/pedido-confirmado?pedidoId=${pedido.id}&session_id={CHECKOUT_SESSION_ID}`,
			);
			parametros.set('cancel_url', 'https://site-loja-fit-da-i2ideias.vercel.app/checkout');
			parametros.set('payment_method_types[0]', 'card');

			pedido.itens.forEach((item, indice) => {
				parametros.set(`line_items[${indice}][price_data][currency]`, 'brl');
				parametros.set(`line_items[${indice}][price_data][product_data][name]`, item.nomeProduto);
				parametros.set(`line_items[${indice}][price_data][unit_amount]`, String(Math.round(item.precoUnitario * 100)));
				parametros.set(`line_items[${indice}][quantity]`, String(item.quantidade));
			});

			// Frete = total salvo - itens, em centavos: a Stripe cobra sempre o total gravado no pedido,
			// mesmo que a tabela de frete mude depois.
			const itensCentavos = pedido.itens.reduce((soma, item) => soma + Math.round(item.precoUnitario * 100) * item.quantidade, 0);
			const freteCentavos = Math.round(pedido.total * 100) - itensCentavos;
			if (freteCentavos < 0) {
				console.error('Total do pedido menor que os itens:', pedido.id);
				return Response.json({ message: 'Pedido com valores inconsistentes.' }, { status: 500 });
			}
			if (freteCentavos > 0) {
				const i = pedido.itens.length;
				parametros.set(`line_items[${i}][price_data][currency]`, 'brl');
				parametros.set(`line_items[${i}][price_data][product_data][name]`, 'Frete');
				parametros.set(`line_items[${i}][price_data][unit_amount]`, String(freteCentavos));
				parametros.set(`line_items[${i}][quantity]`, '1');
			}

			const respostaStripe = await fetch('https://api.stripe.com/v1/checkout/sessions', {
				method: 'POST',
				headers: {
					Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
					'Content-Type': 'application/x-www-form-urlencoded',
				},
				body: parametros,
			});

			const resultadoStripe = (await respostaStripe.json().catch(() => ({}))) as StripeSessionData;

			if (!respostaStripe.ok || !resultadoStripe.url) {
				console.error('Erro ao criar sessão Stripe:', resultadoStripe.error?.message);
				return Response.json({ message: 'Não foi possível iniciar o pagamento de teste.' }, { status: 502 });
			}

			return Response.json({ url: resultadoStripe.url });
		}

		return Response.json({ message: 'Rota não encontrada.' }, { status: 404 });
	} catch (erro) {
		console.error('Erro ao processar requisição:', erro);
		return Response.json({ message: 'Erro ao consultar ou atualizar os dados.' }, { status: 500 });
	} finally {
		await prisma.$disconnect();
	}
}

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		const origin = request.headers.get('Origin');

		if (request.method === 'OPTIONS') {
			return adicionarCors(new Response(null, { status: 204 }), origin);
		}

		try {
			const resposta = await processarRequisicao(request, env);
			return adicionarCors(resposta, origin);
		} catch (erro) {
			console.error('Erro inesperado no Worker:', erro);
			return adicionarCors(Response.json({ message: 'Erro interno do servidor.' }, { status: 500 }), origin);
		}
	},
} satisfies ExportedHandler<Env>;
