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

// Devolve cidade e UF do CEP, null se não existe. Lança erro se o ViaCEP estiver fora do ar.
export async function consultarCep(cepBruto: string): Promise<{ cidade: string; uf: string } | null> {
	// Só 8 números vão para a URL: ninguém consegue montar outro endereço.
	const cep = cepBruto.replace(/\D/g, '');
	if (cep.length !== 8) return null;

	const resposta = await fetch(`https://viacep.com.br/ws/${cep}/json/`, { signal: AbortSignal.timeout(5000) });
	if (resposta.status === 400) return null;
	if (!resposta.ok) throw new Error(`ViaCEP respondeu ${resposta.status}`);
	const endereco = (await resposta.json()) as { erro?: unknown; localidade?: string; uf?: string };
	return endereco.erro || !endereco.uf ? null : { cidade: endereco.localidade ?? '', uf: endereco.uf };
}
