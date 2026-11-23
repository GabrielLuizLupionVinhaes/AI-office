#!/usr/bin/env bash
# Instala ou atualiza o serviço do Escritório IA em ~/.escritorio-ia e o inicia.
# A VPS é compartilhada (várias pessoas entram como root): o script só escreve em "$BASE" (~/.escritorio-ia),
# só manda sinal a um processo que passe na checagem de identidade do serviço e nunca mexe em sshd, usuários
# ou chaves.
#
# Uso (o app roda pelo ssh, com o script como argumento):
#   bash -c '<script>' install <versão>       o tar.gz do serviço chega pelo stdin
#   bash -c '<script>' install --start-only   sem stdin: só inicia o serviço já instalado
# O stdout leva só linhas de protocolo (curl, tar e npm escrevem no stderr):
#   ESCRITORIO_STATUS {json}                  código 0; "server" fica null se o serviço não subiu em 15 s
#   ESCRITORIO_ERROR unsupported <motivo>     código 3
#   ESCRITORIO_ERROR install_failed <motivo>  código 4
set -Eeuo pipefail
CALLER_UMASK="$(umask)"
umask 077

NODE_VERSION='v24.22.3'
NODE_DIST="https://nodejs.org/dist/$NODE_VERSION"
VERSION_ARG_RE='^[0-9A-Za-z.+_-]+$'
STEP='preparação'
NODE_ARCH=''
BASE=''
SERVICE_PIDS=()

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

# Falha prevista: a linha de protocolo e o código 4.
fail() {
  printf 'ESCRITORIO_ERROR install_failed %s\n' "$1"
  exit 4
}

# Servidor fora dos requisitos (Linux x86_64 ou aarch64, glibc 2.28 ou mais nova, xz): código 3.
unsupported() {
  printf 'ESCRITORIO_ERROR unsupported %s\n' "$1"
  exit 3
}

# Falha não prevista de qualquer comando. Dentro de um subshell só sai com erro: quem abriu o subshell vê a
# falha e imprime a linha uma vez só.
on_unexpected_error() {
  if [ "$BASH_SUBSHELL" -gt 0 ]; then exit 4; fi
  printf 'ESCRITORIO_ERROR install_failed falha inesperada (%s)\n' "$STEP"
  exit 4
}

# Passo 1: recusa o que não for Linux x86_64 ou aarch64 com glibc 2.28 ou mais nova.
check_supported() {
  local major='' minor='' rest=''
  probe_platform
  [ "$PLATFORM_OS" = Linux ] || unsupported "o sistema é ${PLATFORM_OS:-desconhecido}, não Linux"
  case "$PLATFORM_ARCH" in
    x86_64) NODE_ARCH='x64' ;;
    aarch64) NODE_ARCH='arm64' ;;
    *) unsupported "a arquitetura ${PLATFORM_ARCH:-desconhecida} não é x86_64 nem aarch64" ;;
  esac
  [ -n "$PLATFORM_GLIBC" ] || unsupported 'glibc não encontrada (é preciso a 2.28 ou mais nova)'
  major="${PLATFORM_GLIBC%%.*}"
  rest="${PLATFORM_GLIBC#*.}"
  minor="${rest%%.*}"
  if [ "$major" -lt 2 ] || { [ "$major" -eq 2 ] && [ "$minor" -lt 28 ]; }; then
    unsupported "a glibc $PLATFORM_GLIBC é anterior à 2.28"
  fi
}

# Se o serviço já roda (o pid do server.json passa na checagem), imprime o status e sai: nunca uma segunda
# instância.
exit_if_running() {
  local pid=''
  pid="$(json_number "$BASE/service/server.json" pid)" || pid=''
  if [ -n "$pid" ] && is_our_service "$pid"; then
    print_status
    exit 0
  fi
}

# Põe em SERVICE_PIDS todo processo vivo do serviço desta instalação, com ou sem server.json: uma partida que
# ainda não gravou o server.json (load demorado, disco lento) também conta.
# A varredura passa por todos os processos do servidor, então o primeiro filtro é o executável: só segue quem
# roda um binário de "$BASE/runtime", o Node privado (também o runtime/node.old apagado, quando o ensure_node
# acabou de trocar o runtime debaixo de um serviço antigo). O nome do processo não serve: no Node 24 o comm é
# "MainThread". O exe vem do readlink do link mágico /proc/<pid>/exe, que não faz I/O na montagem do processo
# nem pega a memória dele (kernel 4.1 ou mais novo): um processo preso numa montagem parada (NFS, sshfs) não
# trava a varredura, que roda com a trava na mão. Nada de stat no cwd de outro processo: is_our_service compara o
# cwd pelo readlink e só depois lê o cmdline.
scan_service_pids() {
  local entry='' pid='' exe='' runtime_dir=''
  SERVICE_PIDS=()
  # Sem runtime não há serviço nosso rodando.
  runtime_dir="$(cd "$BASE/runtime" 2>/dev/null && pwd -P)" || return 0
  [ -n "$runtime_dir" ] || return 0
  for entry in /proc/[1-9]*; do
    pid="${entry#/proc/}"
    exe="$(readlink "$entry/exe" 2>/dev/null)" || continue
    case "$exe" in "$runtime_dir"/*) ;; *) continue ;; esac
    if is_our_service "$pid"; then SERVICE_PIDS+=("$pid"); fi
  done
}

# Se o pid $1 está em SERVICE_PIDS, da última varredura.
in_service_pids() {
  local target=''
  [ "${#SERVICE_PIDS[@]}" -gt 0 ] || return 1
  for target in "${SERVICE_PIDS[@]}"; do
    if [ "$target" = "$1" ]; then return 0; fi
  done
  return 1
}

# Passo 2: o Node privado em "$BASE/runtime/node", baixado de nodejs.org e conferido com o SHASUMS256.txt da
# mesma pasta. Um serviço antigo que ainda roda segue funcionando: o Linux mantém aberto o binário apagado.
ensure_node() {
  local file="node-$NODE_VERSION-linux-$NODE_ARCH.tar.xz" folder="node-$NODE_VERSION-linux-$NODE_ARCH"
  STEP='instalação do Node'
  if [ "$(runtime_version)" = "$NODE_VERSION" ]; then return 0; fi
  command -v sha256sum >/dev/null 2>&1 || fail 'sha256sum ausente'
  rm -rf "$BASE/tmp"
  mkdir -p "$BASE/tmp/extract"
  # Os downloads têm prazo: um download parado seguraria a trava, e toda instalação seguinte daria "outra
  # instalação em andamento".
  if command -v curl >/dev/null 2>&1; then
    # -q, o primeiro argumento, ignora o ~/.curlrc do root, que todos usam e editam neste servidor: opções como
    # --hsts, --cookie-jar ou --trace fariam o curl gravar fora de "$BASE".
    curl -q -fsSL --connect-timeout 30 --max-time 900 --speed-limit 1024 --speed-time 60 -o "$BASE/tmp/$file" "$NODE_DIST/$file" </dev/null >&2 \
      || fail "não foi possível baixar $file"
    curl -q -fsSL --connect-timeout 30 --max-time 900 --speed-limit 1024 --speed-time 60 -o "$BASE/tmp/SHASUMS256.txt" "$NODE_DIST/SHASUMS256.txt" </dev/null >&2 \
      || fail 'não foi possível baixar o SHASUMS256.txt do Node'
  elif command -v wget >/dev/null 2>&1; then
    # O wget grava o estado de HSTS (o nodejs.org manda HSTS) no ~/.wget-hsts, e o Wget2 (o wget do Fedora 40+)
    # grava HSTS, HPKP e OCSP em $XDG_DATA_HOME/wget: os dois apontam para "$BASE/tmp".
    HOME="$BASE/tmp" XDG_DATA_HOME="$BASE/tmp" wget --timeout=30 --tries=2 -qO "$BASE/tmp/$file" "$NODE_DIST/$file" </dev/null >&2 \
      || fail "não foi possível baixar $file"
    HOME="$BASE/tmp" XDG_DATA_HOME="$BASE/tmp" wget --timeout=30 --tries=2 -qO "$BASE/tmp/SHASUMS256.txt" "$NODE_DIST/SHASUMS256.txt" </dev/null >&2 \
      || fail 'não foi possível baixar o SHASUMS256.txt do Node'
  else
    fail 'não há curl nem wget para baixar o Node'
  fi
  grep -q " $file\$" "$BASE/tmp/SHASUMS256.txt" </dev/null || fail "o SHASUMS256.txt não lista $file"
  (cd "$BASE/tmp" && grep " $file\$" SHASUMS256.txt | sha256sum -c -) </dev/null >&2 \
    || fail "$file não confere com o SHASUMS256.txt"
  tar -xJf "$BASE/tmp/$file" --no-same-owner -C "$BASE/tmp/extract" </dev/null >&2 \
    || fail "não foi possível abrir $file"
  if [ "$("$BASE/tmp/extract/$folder/bin/node" -v </dev/null 2>/dev/null || true)" != "$NODE_VERSION" ]; then
    fail "o Node $NODE_VERSION não roda neste servidor"
  fi
  mkdir -p "$BASE/runtime"
  rm -rf "$BASE/runtime/node.old"
  if [ -e "$BASE/runtime/node" ] || [ -L "$BASE/runtime/node" ]; then
    mv "$BASE/runtime/node" "$BASE/runtime/node.old"
  fi
  mv "$BASE/tmp/extract/$folder" "$BASE/runtime/node"
  rm -rf "$BASE/runtime/node.old" "$BASE/tmp"
}

# Passo 3: o pacote novo (o tar.gz do stdin) em "$BASE/service/app.new", com as dependências de produção. Até
# a extração nada lê o stdin; depois dela o stdin passa a ser /dev/null.
prepare_package() {
  local version="$1"
  STEP='extração do pacote'
  mkdir -p "$BASE/service"
  rm -rf "$BASE/service/app.new"
  mkdir -p "$BASE/service/app.new"
  # O tar.exe do Windows grava os arquivos como 0666: sem --no-same-permissions o root os manteria assim.
  tar -xzf - --no-same-owner --no-same-permissions -C "$BASE/service/app.new" >&2 \
    || fail 'não foi possível extrair o pacote do serviço'
  exec </dev/null
  if [ ! -f "$BASE/service/app.new/service.mjs" ] || [ ! -f "$BASE/service/app.new/package-lock.json" ] \
    || [ "$(json_text "$BASE/service/app.new/package.json" version)" != "$version" ]; then
    fail 'pacote corrompido'
  fi
  STEP='npm ci'
  # O cache do npm fica em "$BASE": o ~/.npm é do root, que todos usam neste servidor. Cada pedido ao registro
  # tem prazo (o npm também roda com a trava).
  (cd "$BASE/service/app.new" && PATH="$BASE/runtime/node/bin:$PATH" npm_config_cache="$BASE/npm-cache" npm_config_update_notifier=false npm ci --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error --fetch-timeout=60000 --fetch-retries=2) >&2 \
    || fail 'npm ci falhou no pacote novo'
}

# Passo 4: para o serviço antigo, registrado no server.json ou ainda subindo; só recebe sinal o que passar na
# checagem de identidade. Se algum não parar em 10 s, as pastas não são trocadas: duas instâncias dividiriam
# os mesmos dados, e a que ficasse em app.old perderia o código na instalação seguinte.
stop_old_service() {
  local pid='' target='' waited=0 running=no
  STEP='parada do serviço anterior'
  if [ -e "$BASE/service/server.json" ]; then
    pid="$(json_number "$BASE/service/server.json" pid)" || pid=''
    [ -n "$pid" ] || fail 'pid ilegível no server.json'
  fi
  # Um pid do server.json que ainda é o serviço, com o Node privado, aparece na varredura; um velho (talvez de
  # outro programa agora) não passa na checagem e nunca recebe sinal.
  scan_service_pids
  # O registrado que passa na checagem mas ficou fora da varredura roda outro Node (iniciado à mão): parar só o
  # resto e trocar as pastas deixaria duas instâncias nos mesmos dados. Nada recebe sinal e nada é trocado.
  if [ -n "$pid" ] && is_our_service "$pid" && ! in_service_pids "$pid"; then
    fail 'o serviço em execução não usa o Node do Escritório IA; pare-o manualmente antes de atualizar'
  fi
  [ "${#SERVICE_PIDS[@]}" -gt 0 ] || return 0
  for target in "${SERVICE_PIDS[@]}"; do
    if is_our_service "$target"; then
      kill -TERM "$target" 2>/dev/null || true
    fi
  done
  while :; do
    running=no
    for target in "${SERVICE_PIDS[@]}"; do
      if is_our_service "$target"; then running=yes; fi
    done
    [ "$running" = yes ] || return 0
    [ "$waited" -lt 20 ] || fail 'o serviço anterior não parou'
    sleep 0.5
    waited=$((waited + 1))
  done
}

# Passo 5: app vira app.old (a app.old anterior sai) e app.new vira app.
swap_app_dirs() {
  STEP='troca das pastas'
  rm -rf "$BASE/service/app.old"
  if [ -e "$BASE/service/app" ] || [ -L "$BASE/service/app" ]; then
    mv "$BASE/service/app" "$BASE/service/app.old"
  fi
  mv "$BASE/service/app.new" "$BASE/service/app"
}

# Passos 6 e 7: inicia o serviço, a menos que uma instância já esteja viva (registrada ou ainda subindo), e
# espera até 15 s por um server.json cujo pid passe na checagem de identidade. Se não vier, o status sai com
# "server" null, o fim do service.log vai para o stderr e o código é 0: o app trata como falha ao iniciar.
start_and_report() {
  local pid='' tries=0
  STEP='início do serviço'
  # Nunca uma segunda instância: se uma partida anterior ainda está subindo, só se espera por ela.
  scan_service_pids
  if [ "${#SERVICE_PIDS[@]}" -eq 0 ]; then
    launch_service
  fi
  STEP='espera do serviço'
  while :; do
    pid="$(json_number "$BASE/service/server.json" pid)" || pid=''
    if [ -n "$pid" ] && is_our_service "$pid"; then
      print_status
      exit 0
    fi
    [ "$tries" -lt 30 ] || break
    sleep 0.5
    tries=$((tries + 1))
  done
  print_status
  tail -n 40 "$BASE/service/logs/service.log" >&2 2>/dev/null || true
  exit 0
}

# Lança o serviço com o comando das Global Constraints, com caminhos absolutos em "$BASE".
launch_service() {
  local pid=''
  command -v setsid >/dev/null 2>&1 || fail 'setsid ausente'
  command -v nohup >/dev/null 2>&1 || fail 'nohup ausente'
  # Um pid legível no server.json que não passa na checagem agora é de um arquivo velho: ele sai do caminho
  # para não ser tomado pelo do serviço novo se o número se repetir. Se passar, o serviço acabou de subir.
  pid="$(json_number "$BASE/service/server.json" pid)" || pid=''
  if [ -n "$pid" ]; then
    if is_our_service "$pid"; then return 0; fi
    rm -f "$BASE/service/server.json"
  fi
  mkdir -p "$BASE/service/logs"
  # O serviço volta à umask de quem chamou (os arquivos que os agentes criam nos projetos ficam como com o
  # comando digitado no terminal) e não herda o fd 9 da trava, que senão ficaria presa enquanto ele rodasse.
  cd "$BASE/service/app" && (umask "$CALLER_UMASK"; PATH="$BASE/runtime/node/bin:$PATH" setsid nohup node service.mjs >> "$BASE/service/logs/service.log" 2>&1 < /dev/null 9>&- &) \
    || fail 'a pasta do serviço sumiu'
}

# --start-only: inicia o serviço já instalado, sem atualizar (passos 6 e 7).
start_only() {
  STEP='início do serviço'
  exit_if_running
  [ -f "$BASE/service/app/service.mjs" ] || fail 'o serviço não está instalado'
  [ "$(runtime_version)" = "$NODE_VERSION" ] || fail "o Node privado não é o $NODE_VERSION"
  start_and_report
}

main() {
  local mode="${1:-}" version=''
  unset CDPATH
  case "$CALLER_UMASK" in *[!0-7]* | '') CALLER_UMASK='0022' ;; esac
  case "$mode" in
    --start-only) ;;
    '') fail 'versão do serviço ausente' ;;
    *)
      matches "$VERSION_ARG_RE" "$mode" || fail 'versão do serviço inválida'
      version="$mode"
      ;;
  esac
  if [ -z "${HOME:-}" ] || [ ! -d "$HOME" ]; then fail 'HOME vazio ou não é uma pasta'; fi
  case "$HOME" in /*) ;; *) fail 'HOME não é um caminho absoluto' ;; esac
  BASE="$HOME/.escritorio-ia"
  readonly BASE

  STEP='verificação do servidor'
  check_supported
  if [ -n "$version" ] && [ "$(runtime_version)" != "$NODE_VERSION" ] && ! command -v xz >/dev/null 2>&1; then
    unsupported 'xz ausente'
  fi

  STEP='trava da instalação'
  mkdir -p "$BASE"
  # Duas salas podem conectar ao mesmo servidor ao mesmo tempo: uma instalação de cada vez.
  if command -v flock >/dev/null 2>&1; then
    exec 9>>"$BASE/install.lock"
    flock -n 9 || fail 'outra instalação em andamento'
  fi

  if [ -z "$version" ]; then
    exec </dev/null
    start_only
  fi
  ensure_node
  prepare_package "$version"
  stop_old_service
  swap_app_dirs
  start_and_report
}

trap on_unexpected_error ERR
main "$@"
