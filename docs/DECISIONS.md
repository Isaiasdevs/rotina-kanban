# Decisões de Arquitetura e Segurança (ADR simplificado)

## ADR-001: Stack em JavaScript único
- **Decisão:** Usar Vanilla JS no front-end e Node.js/Express no back-end.
- **Motivo:** Reduzir curva de aprendizado no primeiro projeto completo e focar nos fundamentos da web e de segurança.

## ADR-002: SQLite no MVP
- **Decisão:** Usar SQLite em arquivo local para o banco inicial.
- **Motivo:** Permite aprender modelagem relacional e SQL sem overhead de infraestrutura.

## ADR-003: Regra de confiança e senhas
- **Decisão:** Toda validação, autenticação e proteção de dados ficam no back-end; senhas nunca são salvas em texto puro.
- **Motivo:** O front-end é inspecionável e modificável pelo usuário.

## ADR-004: Isolamento por usuário e cascata relacional
- **Decisão:** Usar chave primária composta `(user_id, id)` em `tickets` e chaves estrangeiras compostas `(user_id, ticket_id)` com `ON DELETE CASCADE` em `ticket_checklist` e `ticket_notes`, exigindo `requireAuth` e filtro por `req.user.id` em todas as rotas.
- **Motivo:** Impedir acesso cruzado entre usuários e garantir limpeza automática de subtarefas e histórico ao excluir um ticket.

## ADR-005: Soft delete via `archived_at` com exclusão definitiva separada
- **Decisão:** Adicionar `archived_at` em `tickets`, ocultar arquivados por padrão no `GET /api/tickets` (com filtro opcional `?archived=1`), alternar arquivo via `POST /api/tickets/:id/archive` e manter `DELETE /api/tickets/:id` atrás de confirmação no modal.
- **Motivo:** Preservar histórico operacional sem poluir o quadro e reduzir exclusões acidentais.

## ADR-006: Geração atômica de `TKT-xxx` por usuário
- **Decisão:** Criar `ticket_sequences (user_id, last_number)`, semear o banco na inicialização e alocar o próximo código dentro de transação `BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK` no `POST /api/tickets`.
- **Motivo:** Evitar colisões de código em criações simultâneas que ocorriam no cálculo em memória anterior.

## ADR-007: Recuperação de senha em operação interna monousuário
- **Decisão:** Não expor reset aberto no front-end nem vazar links de redefinição em logs de produção; priorizar redefinição operacional assistida (CLI com hash e invalidação de sessões) ou chave controlada no servidor quando estritamente necessária.
- **Motivo:** Manter simplicidade e segurança sem custo ou dependência de servidor SMTP para um uso interno de um único gerente.