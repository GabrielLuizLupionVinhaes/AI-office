// SSH_ASKPASS helper: prints the password from the environment, nothing else.
// ssh passes the prompt text as argv[2]; it is ignored on purpose.
const password = process.env.ESCRITORIO_SSH_PW;

if (!password) {
  process.stderr.write('askpass: ESCRITORIO_SSH_PW is not set\n');
  process.exit(1);
}

process.stdout.write(password + '\n');
