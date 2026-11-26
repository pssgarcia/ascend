---
description: Remove AI slop from the branch diff (or a given file/folder) without changing behavior
argument-hint: "[file-or-folder]"
---

# Deslop

Escopo: `$ARGUMENTS`

1. **Defina o escopo.**
   - Sem argumento: audite apenas as linhas alteradas em `git diff main...HEAD` (use `git diff main...HEAD --stat` para a lista de arquivos).
   - Com argumento (arquivo ou pasta): audite apenas esse caminho. Se a branch tocar esse caminho, priorize as linhas de `git diff main...HEAD -- <caminho>`; caso contrário, audite o conteúdo atual do caminho.
   - Não edite nada fora do escopo.

2. **Remova, mantendo o comportamento idêntico:**
   - comentários que apenas narram o que o código faz;
   - `try/catch`, fallbacks e checks defensivos desnecessários em caminhos internos confiáveis (mantenha validação em fronteiras: rede, storage, entrada do usuário, resposta do modelo, banco);
   - `as any` evitáveis (troque pelo tipo correto; se não houver tipo simples, deixe como está);
   - código de compatibilidade morto e edições fora do escopo do PR (reverta-as para o estado da `main`).

3. **Mantenha comentários apenas para:** licença, docstrings de API pública, links de issue/spec (inclui referências `Dnn` de `docs/DECISIONS.md`) que o código não expressa, comportamento não óbvio imposto por biblioteca/plataforma externa e diretivas de ferramenta (`eslint-disable`, `@ts-expect-error`, `prettier-ignore`).

4. **Na dúvida, não remova.** Se uma remoção puder alterar comportamento (ordem de efeitos, erro propagado vs. engolido, valor padrão observável), deixe e cite no resumo. Checks que protegem as regras inegociáveis do `CLAUDE.md` (guardrails do tutor, imutabilidade do histórico, chave só no servidor) nunca contam como "defensivos desnecessários".

5. **Verifique.** Rode `npm run typecheck` e os testes dos workspaces afetados (`npm test --workspace <pacote>`; o mobile já usa `--forceExit`). Se algo falhar por causa da limpeza, desfaça a mudança responsável.

6. **Resuma** em poucas linhas: o que foi removido por categoria (arquivo:linha quando útil), o que foi mantido de propósito e o resultado do typecheck/testes. Não faça commit.
