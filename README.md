
# Rotina Kanban

Web app pessoal para documentar a rotina de trabalho combinando **Kanban**, **tickets estilo Jira** e **checklist (To-Do)**.

## Colunas do fluxo
- Aberto
- Em atendimento
- Aguardando aprovação
- Concluído

## Stack planejada
- **Front-end:** HTML5, CSS3 e JavaScript (Vanilla JS)
- **Back-end:** Node.js + Express
- **Banco de dados:** SQLite
- **Segurança:** validação no back-end, variáveis de ambiente (`.env`), hash de senhas (não armazenar senha em texto puro)

## Estrutura de pastas
- `docs/DECISIONS.md`: registro de decisões técnicas e de segurança
- `public/`: interface inicial (`index.html`, `styles.css`, `app.js`)
- `src/`: servidor, banco e autenticação (etapas seguintes)

## Status do projeto
- [x] Documentação inicial e rascunho de layout
- [ ] Fase 1: Interface e estrutura visual
- [ ] Fase 2: Interatividade no front-end
- [ ] Fase 3: API + SQLite
- [ ] Fase 4: Autenticação e blindagem