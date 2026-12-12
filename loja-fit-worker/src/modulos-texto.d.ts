// Arquivos .md são importados como texto (regra "Text" no wrangler.jsonc).
declare module '*.md' {
	const conteudo: string;
	export default conteudo;
}
