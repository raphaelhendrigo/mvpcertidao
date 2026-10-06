# Próximos passos

1. Integrar motor, repositório, CLI e interface; testar invariantes de origem, idempotência, vínculo único e revisão concorrente.
2. Aplicar exclusivamente migration 0011 no piloto após identificação do alvo, checksums e backup; provar operação sintética em transação revertida, sem alterar humanos reais.
3. Publicar código testado; executar dry-run como runtime, aplicar um lote, verificar checkpoint, retomar universo elegível e repetir para provar idempotência. Reconciliar contagens na origem e no destino.
4. Instalar build isolado do SHA publicado, preservar estado e atualizar apenas piloto 8099 quando a release estiver pronta. Verificar funcionamento da interface e invariantes de acesso.
5. Persistir relatório agregado, amostra restrita e limitações. Precisão/recall precisam de rótulos independentes; preparar uso pelo autor com a própria conta.

Aceite da fatia: entidades e vínculos realmente gravados no destino identificado, origem sem escrita, resultado não conferido consultável, histórico reversível, checkpoint recuperável e métricas com denominadores. Sem esses pontos, registrar entrega parcial e o que falta, sem chamar o percurso completo de pronto.
