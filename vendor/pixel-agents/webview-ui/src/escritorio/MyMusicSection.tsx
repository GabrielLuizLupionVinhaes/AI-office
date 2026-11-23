// escritorio-ia: arquivo novo. A parte "Minhas músicas" das configurações do rádio: a pasta escolhida, quantas
// faixas ela tem e o botão que abre o seletor de pastas do Windows.
import { Button } from '../components/ui/Button.js';
import { myMusic, type MyMusicState } from './myMusic.js';

export function myMusicStatus(state: MyMusicState): string {
  if (state.error) return state.error;
  const library = state.library;
  if (!library) return 'Lendo a pasta…';
  if (!library.folder) return 'Coloque suas músicas numa pasta do PC e escolha-a aqui.';
  const n = library.tracks.length;
  if (n === 0) return 'Nenhum arquivo de áudio nesta pasta (mp3, ogg, wav, m4a, flac).';
  return n === 1 ? '1 faixa' : `${n} faixas`;
}

export function MyMusicSection({ state }: { state: MyMusicState }) {
  const folder = state.library?.folder ?? null;
  return (
    <>
      <span className="text-xs text-text-muted leading-none mt-4">Minhas músicas</span>
      <div className="flex items-center gap-6">
        <span className="flex-1 min-w-0 truncate text-sm text-text" title={folder ?? undefined}>
          {folder ?? 'Nenhuma pasta escolhida'}
        </span>
        <Button size="sm" onClick={() => void myMusic.chooseFolder()}>
          Escolher pasta…
        </Button>
      </div>
      <span className={`text-2xs leading-tight ${state.error ? 'text-danger' : 'text-text-muted'}`}>
        {myMusicStatus(state)}
      </span>
    </>
  );
}
