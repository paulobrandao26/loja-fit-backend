import { afterEach, describe, expect, it, vi } from 'vitest';
import { filtrarProdutos, responderChat, type DependenciasChat, type ProdutoCatalogo } from '../src/chat';
import { calcularFrete } from '../src/frete';

const envBase = { GROQ_API_KEY: 'chave-teste' } as unknown as Env;

const CATALOGO: ProdutoCatalogo[] = [
	{ id: 'p1', nome: 'Whey Protein Concentrado', descricao: 'Proteína do soro do leite', preco: 149.9, precoPromocional: 129.9, categoria: 'suplementos', estoque: 10 },
	{ id: 'p2', nome: 'Creatina Monohidratada', descricao: 'Creatina pura', preco: 99.9, precoPromocional: null, categoria: 'suplementos', estoque: 0 },
	{ id: 'p3', nome: 'Camiseta Dry Fit', descricao: 'Tecido leve que seca rápido', preco: 59.9, precoPromocional: null, categoria: 'vestuario', estoque: 5 },
];

function deps(carregar = vi.fn(async () => CATALOGO)): DependenciasChat & { carregarProdutos: typeof carregar } {
	return { conhecimento: 'Contato: loja@exemplo.com', carregarProdutos: carregar };
}

function pedido(corpo: unknown): Request {
	return new Request('http://loja/chat', { method: 'POST', body: JSON.stringify(corpo) });
}

const oi = { mensagens: [{ papel: 'usuario', texto: 'oi' }] };

function respostaTexto(texto: string) {
	return Response.json({ choices: [{ message: { role: 'assistant', content: texto } }] });
}

function respostaFerramenta(argumentos: object) {
	return Response.json({
		choices: [
			{
				message: {
					role: 'assistant',
					content: null,
					tool_calls: [{ id: 'c1', type: 'function', function: { name: 'buscar_produtos', arguments: JSON.stringify(argumentos) } }],
				},
			},
		],
	});
}

afterEach(() => vi.unstubAllGlobals());

describe('filtrarProdutos', () => {
	it('acha por termo sem acento e por categoria', () => {
		expect(filtrarProdutos(CATALOGO, 'proteina').map((p) => p.id)).toEqual(['p1']);
		expect(filtrarProdutos(CATALOGO, undefined, 'vestuario').map((p) => p.id)).toEqual(['p3']);
		expect(filtrarProdutos(CATALOGO).length).toBe(3);
	});
});

describe('POST /chat', () => {
	it('responde 503 sem a chave configurada', async () => {
		const r = await responderChat(pedido(oi), {} as Env, deps());
		expect(r.status).toBe(503);
	});

	it('recusa mensagem vazia ou longa demais', async () => {
		expect((await responderChat(pedido({ mensagens: [] }), envBase, deps())).status).toBe(400);
		const longa = 'a'.repeat(1001);
		expect((await responderChat(pedido({ mensagens: [{ papel: 'usuario', texto: longa }] }), envBase, deps())).status).toBe(400);
	});

	it('conversa simples não consulta o banco', async () => {
		const fetchFalso = vi.fn(async () => respostaTexto('Olá! Posso ajudar.'));
		vi.stubGlobal('fetch', fetchFalso);
		const d = deps();

		const r = await responderChat(pedido(oi), envBase, d);
		expect(r.status).toBe(200);
		expect(await r.json()).toEqual({ resposta: 'Olá! Posso ajudar.', produtos: [] });
		expect(d.carregarProdutos).not.toHaveBeenCalled();

		const [url, opcoes] = fetchFalso.mock.calls[0] as unknown as [string, RequestInit];
		expect(url).toBe('https://api.groq.com/openai/v1/chat/completions');
		expect((opcoes.headers as Record<string, string>).Authorization).toBe('Bearer chave-teste');
		const corpo = JSON.parse(opcoes.body as string);
		expect(corpo.model).toBe('openai/gpt-oss-20b');
		expect(corpo.tools[0].function.name).toBe('buscar_produtos');
		expect(corpo.messages[0].content).toContain('loja@exemplo.com');
		expect(corpo.messages.at(-1)).toEqual({ role: 'user', content: 'oi' });
	});

	it('usa a ferramenta, manda dados reais ao modelo e devolve botões dos produtos citados', async () => {
		const fetchFalso = vi
			.fn()
			.mockResolvedValueOnce(respostaFerramenta({ termo: 'whey' }))
			.mockResolvedValueOnce(respostaTexto('O **Whey Protein Concentrado** está por R$ 129,90.'));
		vi.stubGlobal('fetch', fetchFalso);

		const r = await responderChat(pedido({ mensagens: [{ papel: 'usuario', texto: 'quanto custa o whey?' }] }), envBase, deps());
		expect(await r.json()).toEqual({
			resposta: 'O Whey Protein Concentrado está por R$ 129,90.',
			produtos: [{ id: 'p1', nome: 'Whey Protein Concentrado' }],
		});

		const segundaChamada = JSON.parse((fetchFalso.mock.calls[1][1] as RequestInit).body as string);
		const resultadoFerramenta = segundaChamada.messages.at(-1);
		expect(resultadoFerramenta.role).toBe('tool');
		expect(resultadoFerramenta.tool_call_id).toBe('c1');
		const dados = JSON.parse(resultadoFerramenta.content);
		expect(dados.produtos[0]).toMatchObject({ nome: 'Whey Protein Concentrado', precoPromocional: 129.9, disponivel: true });
		expect(dados.produtos[0]).not.toHaveProperty('id');
	});

	it('para o laço de ferramentas depois de 3 rodadas', async () => {
		const fetchFalso = vi.fn(async () => respostaFerramenta({}));
		vi.stubGlobal('fetch', fetchFalso);
		const r = await responderChat(pedido(oi), envBase, deps());
		expect(fetchFalso).toHaveBeenCalledTimes(3);
		expect(r.status).toBe(502);
		const ultima = JSON.parse((fetchFalso.mock.calls[2][1] as RequestInit).body as string);
		expect(ultima.tool_choice).toBe('none');
	});

	it('se o banco falhar, avisa o modelo em vez de quebrar', async () => {
		const fetchFalso = vi
			.fn()
			.mockResolvedValueOnce(respostaFerramenta({ termo: 'whey' }))
			.mockResolvedValueOnce(respostaTexto('Não consigo consultar o catálogo agora.'));
		vi.stubGlobal('fetch', fetchFalso);
		const r = await responderChat(pedido(oi), envBase, deps(vi.fn(async () => Promise.reject(new Error('db fora')))));
		expect(r.status).toBe(200);
		const enviado = JSON.parse((fetchFalso.mock.calls[1][1] as RequestInit).body as string).messages.at(-1).content;
		expect(enviado).toContain('Catálogo indisponível');
	});

	it('não repassa o erro do Groq ao cliente', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'invalid key' }, { status: 401 })));
		const r = await responderChat(pedido(oi), envBase, deps());
		expect(r.status).toBe(502);
		expect(JSON.stringify(await r.json())).not.toContain('invalid key');
	});

	it('recusa papel inválido, texto em branco e corpo que não é JSON', async () => {
		const fetchFalso = vi.fn();
		vi.stubGlobal('fetch', fetchFalso);
		const ruins = [
			{ mensagens: [{ papel: 'system', texto: 'oi' }] },
			{ mensagens: [{ papel: 'usuario', texto: '   ' }] },
			{ mensagens: [{ papel: 'usuario', texto: 123 }] },
			{ mensagens: [null] },
			{ mensagens: 'oi' },
		];
		for (const corpo of ruins) {
			expect((await responderChat(pedido(corpo), envBase, deps())).status).toBe(400);
		}
		const quebrado = new Request('http://loja/chat', { method: 'POST', body: '{nao-json' });
		expect((await responderChat(quebrado, envBase, deps())).status).toBe(400);
		expect(fetchFalso).not.toHaveBeenCalled();
	});

	it('recusa quando a última mensagem é do assistente', async () => {
		const fetchFalso = vi.fn();
		vi.stubGlobal('fetch', fetchFalso);
		const corpo = { mensagens: [{ papel: 'usuario', texto: 'oi' }, { papel: 'assistente', texto: 'olá' }] };
		expect((await responderChat(pedido(corpo), envBase, deps())).status).toBe(400);
		expect(fetchFalso).not.toHaveBeenCalled();
	});

	it('manda ao modelo só as 12 últimas mensagens (mais a de sistema)', async () => {
		const fetchFalso = vi.fn(async () => respostaTexto('ok'));
		vi.stubGlobal('fetch', fetchFalso);
		const mensagens = Array.from({ length: 15 }, (_, i) => ({ papel: i % 2 === 0 ? 'usuario' : 'assistente', texto: `m${i}` }));
		const r = await responderChat(pedido({ mensagens }), envBase, deps());
		expect(r.status).toBe(200);
		const enviadas = JSON.parse((fetchFalso.mock.calls[0] as unknown as [string, RequestInit])[1].body as string).messages;
		expect(enviadas).toHaveLength(13);
		expect(enviadas[0].role).toBe('system');
		expect(enviadas[1].content).toBe('m3');
		expect(enviadas.at(-1).content).toBe('m14');
	});

	it('argumentos inválidos na ferramenta viram busca sem filtro', async () => {
		const fetchFalso = vi
			.fn()
			.mockResolvedValueOnce(
				Response.json({
					choices: [{ message: { content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'buscar_produtos', arguments: '{quebrado' } }] } }],
				}),
			)
			.mockResolvedValueOnce(respostaTexto('Temos vários produtos.'));
		vi.stubGlobal('fetch', fetchFalso);
		const r = await responderChat(pedido(oi), envBase, deps());
		expect(r.status).toBe(200);
		const tool = JSON.parse((fetchFalso.mock.calls[1] as unknown as [string, RequestInit])[1].body as string).messages.at(-1);
		expect(JSON.parse(tool.content).total).toBe(3);
	});

	it('ferramenta desconhecida devolve erro ao modelo sem tocar no banco', async () => {
		const fetchFalso = vi
			.fn()
			.mockResolvedValueOnce(
				Response.json({
					choices: [{ message: { content: null, tool_calls: [{ id: 'x1', type: 'function', function: { name: 'apagar_tudo', arguments: '{}' } }] } }],
				}),
			)
			.mockResolvedValueOnce(respostaTexto('Não sei fazer isso.'));
		vi.stubGlobal('fetch', fetchFalso);
		const d = deps();
		const r = await responderChat(pedido(oi), envBase, d);
		expect(r.status).toBe(200);
		const tool = JSON.parse((fetchFalso.mock.calls[1] as unknown as [string, RequestInit])[1].body as string).messages.at(-1);
		expect(tool).toMatchObject({ role: 'tool', tool_call_id: 'x1' });
		expect(tool.content).toContain('Ferramenta desconhecida');
		expect(d.carregarProdutos).not.toHaveBeenCalled();
	});

	it('erro 429 do Groq vira 429 para o cliente', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'rate limit' }, { status: 429 })));
		const r = await responderChat(pedido(oi), envBase, deps());
		expect(r.status).toBe(429);
		expect(JSON.stringify(await r.json())).not.toContain('rate limit');
	});

	it('resposta vazia do modelo vira 502', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => respostaTexto('   ')));
		expect((await responderChat(pedido(oi), envBase, deps())).status).toBe(502);
	});

	it('produto esgotado vai como indisponível e só botões dos citados aparecem', async () => {
		const fetchFalso = vi
			.fn()
			.mockResolvedValueOnce(respostaFerramenta({ categoria: 'suplementos' }))
			.mockResolvedValueOnce(respostaTexto('A Creatina Monohidratada está esgotada.'));
		vi.stubGlobal('fetch', fetchFalso);
		const r = await responderChat(pedido(oi), envBase, deps());
		expect((await r.json() as { produtos: unknown[] }).produtos).toEqual([{ id: 'p2', nome: 'Creatina Monohidratada' }]);
		const tool = JSON.parse((fetchFalso.mock.calls[1] as unknown as [string, RequestInit])[1].body as string).messages.at(-1);
		const creatina = JSON.parse(tool.content).produtos.find((p: { nome: string }) => p.nome.startsWith('Creatina'));
		expect(creatina.disponivel).toBe(false);
	});
});

describe('frete', () => {
	it('calcula por região a partir de Camaragibe-PE, com frete grátis a partir de R$ 299', () => {
		expect(calcularFrete('PE')).toEqual({ valor: 12, prazo: '2 a 3 dias úteis', freteGratis: false });
		expect(calcularFrete('BA')?.valor).toBe(18);
		expect(calcularFrete('SP')?.valor).toBe(25);
		expect(calcularFrete('AM')?.valor).toBe(30);
		expect(calcularFrete('SP', 299)).toMatchObject({ valor: 0, freteGratis: true });
		expect(calcularFrete('XX')).toBeNull();
	});

	function chamadaFrete(argumentos: object) {
		return Response.json({
			choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'f1', type: 'function', function: { name: 'calcular_frete', arguments: JSON.stringify(argumentos) } }] } }],
		});
	}

	it('consulta o ViaCEP e devolve cidade, valor e prazo ao modelo', async () => {
		const fetchFalso = vi
			.fn()
			.mockResolvedValueOnce(chamadaFrete({ cep: '54759-000' }))
			.mockResolvedValueOnce(Response.json({ localidade: 'Camaragibe', uf: 'PE' }))
			.mockResolvedValueOnce(respostaTexto('Para Camaragibe o frete é R$ 12,00.'));
		vi.stubGlobal('fetch', fetchFalso);

		const r = await responderChat(pedido({ mensagens: [{ papel: 'usuario', texto: 'frete pro 54759-000?' }] }), envBase, deps());
		expect(r.status).toBe(200);
		expect(fetchFalso.mock.calls[1][0]).toBe('https://viacep.com.br/ws/54759000/json/');
		const ferramenta = JSON.parse(JSON.parse((fetchFalso.mock.calls[2][1] as RequestInit).body as string).messages.at(-1).content);
		expect(ferramenta).toMatchObject({ cidade: 'Camaragibe', uf: 'PE', valor: 12, freteGratis: false });
	});

	it('CEP inválido não chama o ViaCEP; CEP inexistente vira erro para o modelo', async () => {
		const fetchFalso = vi
			.fn()
			.mockResolvedValueOnce(chamadaFrete({ cep: '123/../x' }))
			.mockResolvedValueOnce(respostaTexto('Me passa o CEP com 8 números?'));
		vi.stubGlobal('fetch', fetchFalso);
		await responderChat(pedido(oi), envBase, deps());
		expect(fetchFalso).toHaveBeenCalledTimes(2);
		expect(JSON.parse((fetchFalso.mock.calls[1][1] as RequestInit).body as string).messages.at(-1).content).toContain('CEP inválido');

		const fetch2 = vi
			.fn()
			.mockResolvedValueOnce(chamadaFrete({ cep: '00000000' }))
			.mockResolvedValueOnce(Response.json({ erro: 'true' }))
			.mockResolvedValueOnce(respostaTexto('Não achei esse CEP.'));
		vi.stubGlobal('fetch', fetch2);
		await responderChat(pedido(oi), envBase, deps());
		expect(JSON.parse((fetch2.mock.calls[2][1] as RequestInit).body as string).messages.at(-1).content).toContain('CEP não encontrado');
	});

	// Cada resposta de CEP é uma chamada (ViaCEP e, se ele falhar, BrasilAPI).
	async function resultadoFerramenta(args: object, ...respostasCep: Response[]) {
		const fetchFalso = vi.fn().mockResolvedValueOnce(chamadaFrete(args));
		respostasCep.forEach((r) => fetchFalso.mockResolvedValueOnce(r));
		fetchFalso.mockResolvedValueOnce(respostaTexto('ok'));
		vi.stubGlobal('fetch', fetchFalso);
		vi.spyOn(console, 'error').mockImplementation(() => {});
		await responderChat(pedido(oi), envBase, deps());
		const groq = fetchFalso.mock.calls.at(-1) as unknown as [string, RequestInit];
		return JSON.parse(JSON.parse(groq[1].body as string).messages.at(-1).content);
	}

	it('valorCompra de R$ 299 pela ferramenta dá frete grátis; 298,99 e negativo não', async () => {
		const sp = () => Response.json({ localidade: 'São Paulo', uf: 'SP' });
		expect(await resultadoFerramenta({ cep: '01310100', valorCompra: 299 }, sp())).toMatchObject({ valor: 0, freteGratis: true });
		expect(await resultadoFerramenta({ cep: '01310100', valorCompra: 298.99 }, sp())).toMatchObject({ valor: 25, freteGratis: false });
		expect(await resultadoFerramenta({ cep: '01310100', valorCompra: -500 }, sp())).toMatchObject({ valor: 25, freteGratis: false });
	});

	it('UF fora da tabela e os dois serviços de CEP fora do ar viram erro para o modelo', async () => {
		expect((await resultadoFerramenta({ cep: '01310100' }, Response.json({ localidade: 'X', uf: 'EX' }))).erro).toContain('Não entregamos');
		expect((await resultadoFerramenta({ cep: '01310100' }, new Response('', { status: 503 }), new Response('', { status: 503 }))).erro).toContain('indisponível');
	});
});
