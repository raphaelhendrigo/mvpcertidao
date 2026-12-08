# ADR-023 — Consolidação técnica anterior à conferência

Data: 2026-10-06. Estado: aceita para implementação no piloto isolado.

O requisito mudou: uma proposta textual não basta. O robô materializa resultados derivados, com autoria robótica e estado humano `NAO_CONFERIDO`. Isso não é publicação validada e não altera os gates de dupla revisão da publicação existente.

Reutilizamos a abstração assíncrona de persistência, o leitor protegido de snapshot, os perfis da curadoria e a interface do piloto. Criamos tabelas `curated.consolidacao_*` porque as tabelas `saneamento_pj_*` são cópias protegidas da origem e `curated.entidade_*` descrevem publicação validada. Reutilizar essas tabelas gravando nelas destruiria a distinção e o histórico.

Na fonte disponível faltam identificadores completos por cadastro. Pseudônimos de blocos legados e nomes truncados não autorizam novas fusões. A primeira política materializa entidades individuais elegíveis; marca suspeitas de pessoa física como exclusão explícita; conserva aliases, originais, derivados e candidatos sem os aplicar. CNPJ completo só será validado quando uma fonte autorizada realmente o fornecer. Não inferir identificadores de máscaras/hashes.

Identidade técnica estável se ancora na chave imutável do cadastro dentro do snapshot, não no nome selecionado nem no conjunto variável de membros. Nova versão de conteúdo exige nova conferência. Revisões e reversões são eventos compensatórios com versão esperada; não restauram o banco inteiro. Reaplicação não sobrescreve decisão humana posterior.

A aplicação não consome esses resultados no serviço de certidão. Precisão, recall e eficácia cadastral ficam não avaliados sem rótulos humanos independentes. O baseline inicial e a política conservadora precisam ser reportados com unidades e limitações.
