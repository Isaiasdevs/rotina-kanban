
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