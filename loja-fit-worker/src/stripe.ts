// Confere o cabeçalho Stripe-Signature (HMAC SHA-256 do "timestamp.corpo"), recusando eventos com mais de 5 minutos.
export async function validarAssinaturaStripe(corpo: string, assinatura: string | null, segredo: string): Promise<boolean> {
	if (!assinatura || !segredo) return false;

	const partes = assinatura.split(',').map((parte) => parte.trim());
	const timestamp = partes.find((parte) => parte.startsWith('t='))?.slice(2);
	const assinaturasV1 = partes.filter((parte) => parte.startsWith('v1=')).map((parte) => parte.slice(3));

	if (!timestamp || assinaturasV1.length === 0) return false;

	const timestampNumero = Number(timestamp);
	const agora = Math.floor(Date.now() / 1000);

	if (!Number.isSafeInteger(timestampNumero) || Math.abs(agora - timestampNumero) > 300) {
		return false;
	}

	const codificador = new TextEncoder();
	const chave = await crypto.subtle.importKey('raw', codificador.encode(segredo), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);

	const assinaturaCalculada = await crypto.subtle.sign('HMAC', chave, codificador.encode(`${timestamp}.${corpo}`));

	const assinaturaEsperada = Array.from(new Uint8Array(assinaturaCalculada))
		.map((byte) => byte.toString(16).padStart(2, '0'))
		.join('');

	return assinaturasV1.some((assinaturaRecebida) => {
		if (assinaturaRecebida.length !== assinaturaEsperada.length) return false;

		let diferenca = 0;
		for (let i = 0; i < assinaturaEsperada.length; i++) {
			diferenca |= assinaturaRecebida.charCodeAt(i) ^ assinaturaEsperada.charCodeAt(i);
		}

		return diferenca === 0;
	});
}
