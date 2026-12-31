#!/bin/sh
# Instala OMP e Bun fixados em um diretório isolado. Não toca na instalação global.
# Uso: scripts/omp-isolated-install.sh <diretório>
# Para a instalação usada pelo maestro-cli, com o registro que permite atualizar e remover: maestro-cli install
set -eu
OMP_VERSION="${MAESTRO_OMP_VERSION:-19.8.2}"
BUN_VERSION="${MAESTRO_OMP_BUN_VERSION:-1.4.5}"
if [ -z "${1:-}" ]; then
  echo "Informe o diretório. Para instalar o ambiente do maestro-cli, use: maestro-cli install" >&2
  exit 2
fi
dir="$1"
mkdir -p "$dir"
cd "$dir"
[ -f package.json ] || npm init -y >/dev/null
npm install --ignore-scripts "@oh-my-pi/pi-coding-agent@$OMP_VERSION" "bun@$BUN_VERSION"
(cd node_modules/bun && node install.js)
echo "OMP $OMP_VERSION e Bun $BUN_VERSION instalados em $(pwd). Execute com:"
echo "  PI_CODING_AGENT_DIR=$(pwd)/agent $(pwd)/node_modules/.bin/bun $(pwd)/node_modules/@oh-my-pi/pi-coding-agent/src/cli.ts"
