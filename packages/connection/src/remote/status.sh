#!/usr/bin/env bash
# Status do Escritório IA neste servidor: o que está instalado em ~/.escritorio-ia e se o serviço roda.
# Só lê: não escreve nada e não manda sinal a nenhum processo.
# O app roda este script com `bash -s` e o texto dele pelo stdin. Nenhum comando pode ler o stdin (engoliria
# o resto do script), por isso tudo fica em funções chamadas na última linha e os comandos externos leem
# /dev/null.
# Saída: sempre uma única linha `ESCRITORIO_STATUS {json}` no stdout e código 0, mesmo sem nada instalado.
set -euo pipefail

# >>> bloco comum (igual em status.sh e install.sh)
# Todo valor do JSON de status passa por uma destas expressões; o que não passar vira null.
TEXT_RE='^[A-Za-z0-9._+:-]+$'
TOKEN_RE='^[0-9a-f]+$'
NUMBER_RE='^[0-9]+$'
PID_RE='^[1-9][0-9]*$'
GLIBC_RE='^[0-9]{1,4}[.][0-9]{1,4}([.][0-9]{1,4})*$'
PLATFORM_OS=''
PLATFORM_ARCH=''
PLATFORM_GLIBC=''

# Se o texto $2 casa com a expressão $1, no locale C (onde faixas como A-Z só pegam ASCII).
matches() { (LC_ALL=C; [[ $2 =~ $1 ]]); }

# Primeiro valor de texto da chave $2 no JSON do arquivo $1, com ou sem espaços em volta do ":"; vazio se
# não houver.
json_text() {
  local found=''
  [ -f "$1" ] || return 0
  found="$(LC_ALL=C grep -a -o -E "\"$2\"[[:space:]]*:[[:space:]]*\"[^\"]*\"" -- "$1" </dev/null 2>/dev/null)" || true
  found="${found%%$'\n'*}"
  found="${found#*:}"
  found="${found#*\"}"
  printf '%s' "${found%\"}"
}

# Primeiro valor inteiro da chave $2 no JSON do arquivo $1 (seguido de "," "}" ou fim de linha); vazio se
# não houver.
json_number() {
  local found=''
  [ -f "$1" ] || return 0
  found="$(LC_ALL=C grep -a -o -E "\"$2\"[[:space:]]*:[[:space:]]*[0-9]+[[:space:]]*([,}]|\$)" -- "$1" </dev/null 2>/dev/null)" || true
  found="${found%%$'\n'*}"
  found="${found#*:}"
  printf '%s' "${found//[!0-9]/}"
}

# O texto $2 entre aspas se casar com a expressão $1; senão null.
json_text_or_null() {
  if matches "$1" "$2"; then printf '"%s"' "$2"; else printf 'null'; fi
}

# O inteiro $1 sem zeros à esquerda; null se não for só dígitos.
json_number_or_null() {
  local digits="$1"
  if ! matches "$NUMBER_RE" "$digits"; then
    printf 'null'
    return 0
  fi
  digits="${digits#"${digits%%[!0]*}"}"
  printf '%s' "${digits:-0}"
}

# Sistema, arquitetura e versão da glibc (só o número do fim da primeira linha do `ldd --version`); vazio no
# que não der para saber.
probe_platform() {
  local first=''
  PLATFORM_OS="$(uname -s </dev/null 2>/dev/null)" || PLATFORM_OS=''
  PLATFORM_ARCH="$(uname -m </dev/null 2>/dev/null)" || PLATFORM_ARCH=''
  first="$(ldd --version </dev/null 2>/dev/null)" || first=''
  first="${first%%$'\n'*}"
  PLATFORM_GLIBC="${first##*[[:space:]]}"
  matches "$TEXT_RE" "$PLATFORM_OS" || PLATFORM_OS=''
  matches "$TEXT_RE" "$PLATFORM_ARCH" || PLATFORM_ARCH=''
  matches "$GLIBC_RE" "$PLATFORM_GLIBC" || PLATFORM_GLIBC=''
}

# Versão do Node privado (`node -v`); vazio se não estiver instalado ou não rodar.
runtime_version() {
  [ -x "$BASE/runtime/node/bin/node" ] || return 0
  "$BASE/runtime/node/bin/node" -v </dev/null 2>/dev/null || true
}

# Se o pid $1 é o serviço desta instalação. A VPS é compartilhada e o número que ficou no server.json pode
# ter passado a outro programa, então só conta se o pid estiver vivo, estiver na pasta do app e tiver
# exatamente o argv da partida, `node service.mjs` (cada um pode vir com caminho). É mais estrita que a regra
# do próprio serviço (isServiceProcess): um `vim service.mjs` aberto na pasta do app não passa.
is_our_service() {
  local pid="$1" app_dir='' proc_cwd='' arg='' count=0 first='' second=''
  matches "$PID_RE" "$pid" || return 1
  kill -0 "$pid" 2>/dev/null || return 1
  app_dir="$(cd "$BASE/service/app" 2>/dev/null && pwd -P)" || return 1
  proc_cwd="$(readlink "/proc/$pid/cwd" 2>/dev/null)" || return 1
  [ -n "$app_dir" ] && [ -n "$proc_cwd" ] && [ "$proc_cwd" = "$app_dir" ] || return 1
  while IFS= read -r -d '' arg || [ -n "$arg" ]; do
    count=$((count + 1))
    if [ "$count" -eq 1 ]; then first="$arg"; elif [ "$count" -eq 2 ]; then second="$arg"; fi
  done 2>/dev/null < "/proc/$pid/cmdline" || return 1
  [ "$count" -eq 2 ] || return 1
  case "$first" in node | */node) ;; *) return 1 ;; esac
  case "$second" in service.mjs | */service.mjs) ;; *) return 1 ;; esac
}

# Imprime a linha ESCRITORIO_STATUS com o estado de agora. Sem "$BASE" (HOME inválido), só a plataforma.
print_status() {
  local runtime='' installed='' pid='' running=false server=null turns='' port='' token='' version=''
  probe_platform
  if [ -n "$BASE" ]; then
    runtime="$(runtime_version)" || runtime=''
    installed="$(json_text "$BASE/service/app/package.json" version)" || installed=''
    pid="$(json_number "$BASE/service/server.json" pid)" || pid=''
    if [ -n "$pid" ] && is_our_service "$pid"; then
      running=true
      port="$(json_number "$BASE/service/server.json" port)" || port=''
      token="$(json_text "$BASE/service/server.json" token)" || token=''
      version="$(json_text "$BASE/service/server.json" serviceVersion)" || version=''
      if matches "$NUMBER_RE" "$port" && matches "$TOKEN_RE" "$token" && matches "$TEXT_RE" "$version"; then
        server="{\"port\":$(json_number_or_null "$port"),\"token\":\"$token\",\"serviceVersion\":\"$version\"}"
      fi
    fi
    turns="$(json_number "$BASE/service/state.json" activeTurns)" || turns=''
  fi
  printf 'ESCRITORIO_STATUS {"os":"%s","arch":"%s","glibc":%s,"runtimeVersion":%s,"installedVersion":%s,"running":%s,"server":%s,"activeTurns":%s}\n' \
    "$PLATFORM_OS" "$PLATFORM_ARCH" "$(json_text_or_null "$GLIBC_RE" "$PLATFORM_GLIBC")" \
    "$(json_text_or_null "$TEXT_RE" "$runtime")" "$(json_text_or_null "$TEXT_RE" "$installed")" \
    "$running" "$server" "$(json_number_or_null "$turns")"
}
# <<< bloco comum

main() {
  unset CDPATH 2>/dev/null || true
  BASE=''
  if [ -n "${HOME:-}" ] && [ -d "$HOME" ]; then
    BASE="$HOME/.escritorio-ia"
  fi
  print_status
}

main "$@"
