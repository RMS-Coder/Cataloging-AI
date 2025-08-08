
# Catalogar aulas com IA

---
## Versão 1

- Para exectar sem IA use:

```bash
node scan.js
```

- Para executar com IA use node.

```bash
OLLAMA_MODEL=phi3 node scan.js ./aulas
```


---
## Versão 2 - Utilizando IA

- Instalar dependências
```bash
npm install fast-glob fs-extra cheerio node-fetch


- Executar com pasta padrão (./aulas)
```bash
node scan.js
```

- Ou especificar outra pasta
```bash
node scan.js ./outra-pasta
```

- Para desativar o Ollama (usar apenas heurística)
USE_OLLAMA=false node scan.js


- Instalação do Ollama.

```bash
curl -fsSL https://ollama.com/install.sh | sh
```

- Iniciar o servidor

```bash
ollama serve
```

- Baixar o modelo llama3.

```bash
ollama pull llama3
```

- Ou isntalar o modelo mais leve.

```bash
ollama pull mistral
```

- Executar o llama3

```bash
ollama run llama3
```

- Ou executar o mistral

```bash
ollama run mistral
```

### Testar o Ollama

- Execute no terminal
```bash
curl http://localhost:11434/api/tags
```

```bash
curl http://localhost:11434/api/generate -d '{
  "model": "llama3",
  "prompt": "Por que o céu é azul?",
  "stream": false
}'
```

- Para listar os modelos disponíveis
```bash
ollama list
```

- Se precisar de debug:
```bash
DEBUG=true OLLAMA_URL="http://localhost:11434/api" node scan.js
```

#### Modelos leves recomendados

Além do llama3 e mistral, você pode considerar:

- phi3: Muito leve e rápido

- gemma:2b: Versão pequena do modelo da Google

- llama2-uncensored: Versão menor do Llama 2