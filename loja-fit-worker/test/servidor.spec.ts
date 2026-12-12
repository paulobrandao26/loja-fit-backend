import { afterEach, describe, expect, it, vi } from 'vitest';
import { calcularFrete, consultarCep } from '../src/frete';
import { validarAssinaturaStripe } from '../src/stripe';

afterEach(() => vi.unstubAllGlobals());

describe('consultarCep', () => {
	it('manda só os 8 números ao ViaCEP e devolve cidade e UF', async () => {
		const fetchFalso = vi.fn(async () => Response.json({ localidade: 'São Paulo', uf: 'SP' }));
		vi.stubGlobal('fetch', fetchFalso);
		expect(await consultarCep('01310-100')).toEqual({ cidade: 'São Paulo', uf: 'SP' });
		expect((fetchFalso.mock.calls[0] as unknown as [string])[0]).toBe('https://viacep.com.br/ws/01310100/json/');
	});

	it('CEP inválido não chama o ViaCEP; CEP inexistente vira null; ViaCEP fora do ar lança erro', async () => {
		const fetchFalso = vi.fn(async () => Response.json({ erro: 'true' }));
		vi.stubGlobal('fetch', fetchFalso);
		expect(await consultarCep('12/../x')).toBeNull();
		expect(fetchFalso).not.toHaveBeenCalled();
		expect(await consultarCep('00000000')).toBeNull();

		vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 503 })));
		await expect(consultarCep('01310100')).rejects.toThrow();
	});

	it('se o ViaCEP falhar (ex.: 523 vindo da Cloudflare), usa a BrasilAPI', async () => {
		const fetchFalso = vi
			.fn()
			.mockResolvedValueOnce(new Response('', { status: 523 }))
			.mockResolvedValueOnce(Response.json({ city: 'Camaragibe', state: 'PE' }));
		vi.stubGlobal('fetch', fetchFalso);
		expect(await consultarCep('54759-000')).toEqual({ cidade: 'Camaragibe', uf: 'PE' });
		expect((fetchFalso.mock.calls[1] as unknown as [string])[0]).toBe('https://brasilapi.com.br/api/cep/v1/54759000');

		vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response('', { status: 523 })).mockResolvedValueOnce(new Response('', { status: 404 })));
		expect(await consultarCep('00000000')).toBeNull();
	});

	it('frete grátis a partir de R$ 299 em qualquer região', () => {
		expect(calcularFrete('PE', 298.99)?.valor).toBe(12);
		expect(calcularFrete('AM', 299)).toMatchObject({ valor: 0, freteGratis: true });
	});
});

describe('validarAssinaturaStripe', () => {
	async function assinar(corpo: string, segredo: string, t = Math.floor(Date.now() / 1000)) {
		const chave = await crypto.subtle.importKey('raw', new TextEncoder().encode(segredo), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
		const sig = await crypto.subtle.sign('HMAC', chave, new TextEncoder().encode(`${t}.${corpo}`));
		return `t=${t},v1=${[...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
	}

	it('aceita assinatura certa e recusa segredo errado, corpo alterado e evento antigo', async () => {
		const corpo = '{"type":"checkout.session.completed"}';
		expect(await validarAssinaturaStripe(corpo, await assinar(corpo, 'whsec_ok'), 'whsec_ok')).toBe(true);
		expect(await validarAssinaturaStripe(corpo, await assinar(corpo, 'outro'), 'whsec_ok')).toBe(false);
		expect(await validarAssinaturaStripe('{"type":"x"}', await assinar(corpo, 'whsec_ok'), 'whsec_ok')).toBe(false);
		const antigo = Math.floor(Date.now() / 1000) - 600;
		expect(await validarAssinaturaStripe(corpo, await assinar(corpo, 'whsec_ok', antigo), 'whsec_ok')).toBe(false);
		expect(await validarAssinaturaStripe(corpo, null, 'whsec_ok')).toBe(false);
	});
});
