// Frete: o CD (fictício) fica em Camaragibe-PE. O preço depende só do estado de destino.
// shortcut: tabela fixa por região; numa loja real, trocar pela API dos Correios ou do Melhor Envio.

export const FRETE_GRATIS_A_PARTIR = 299;

const FAIXAS_FRETE = [
	{ estados: ['PE'], valor: 12, prazo: '2 a 3 dias úteis' },
	{ estados: ['AL', 'BA', 'CE', 'MA', 'PB', 'PI', 'RN', 'SE'], valor: 18, prazo: '4 a 6 dias úteis' },
	{ estados: ['ES', 'MG', 'RJ', 'SP', 'PR', 'RS', 'SC'], valor: 25, prazo: '6 a 9 dias úteis' },
	{ estados: ['AC', 'AM', 'AP', 'PA', 'RO', 'RR', 'TO', 'DF', 'GO', 'MS', 'MT'], valor: 30, prazo: '8 a 12 dias úteis' },
];

export interface Frete {
	valor: number;
	prazo: string;
	freteGratis: boolean;
}

export function calcularFrete(uf: string, valorCompra?: number): Frete | null {
	const faixa = FAIXAS_FRETE.find((f) => f.estados.includes(uf));
	if (!faixa) return null;
	// Em centavos: a soma em float pode dar 298,9999… num carrinho de R$ 299.
	const gratis = valorCompra !== undefined && Math.round(valorCompra * 100) >= FRETE_GRATIS_A_PARTIR * 100;
	return { valor: gratis ? 0 : faixa.valor, prazo: faixa.prazo, freteGratis: gratis };
}

type Endereco = { cidade: string; uf: string };

// Devolve cidade e UF do CEP, null se não existe. Lança erro se os dois serviços estiverem fora do ar.
// O ViaCEP recusa chamadas vindas da Cloudflare (erro 523), então a BrasilAPI é a segunda opção.
export async function consultarCep(cepBruto: string): Promise<Endereco | null> {
	// Só 8 números vão para a URL: ninguém consegue montar outro endereço.
	const cep = cepBruto.replace(/\D/g, '');
	if (cep.length !== 8) return null;

	try {
		const resposta = await fetch(`https://viacep.com.br/ws/${cep}/json/`, { signal: AbortSignal.timeout(4000) });
		if (resposta.ok) {
			const e = (await resposta.json()) as { erro?: unknown; localidade?: string; uf?: string };
			return e.erro || !e.uf ? null : { cidade: e.localidade ?? '', uf: e.uf };
		}
	} catch {
		// Cai para a BrasilAPI.
	}

	const resposta = await fetch(`https://brasilapi.com.br/api/cep/v1/${cep}`, { signal: AbortSignal.timeout(4000) });
	if (resposta.status === 404) return null;
	if (!resposta.ok) throw new Error(`BrasilAPI respondeu ${resposta.status}`);
	const e = (await resposta.json()) as { city?: string; state?: string };
	return e.state ? { cidade: e.city ?? '', uf: e.state } : null;
}
