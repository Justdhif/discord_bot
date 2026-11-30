import type {
  MusicResolverService,
  ResolvedSongTrack,
} from '../../domain/services/music-provider.js';
import { validateMusicQueryInput } from '../validation/music-query.js';

export interface PlaySongInput {
  song: string;
  artist: string | null;
}

export class PlaySongUseCase {
  constructor(private readonly musicResolver: MusicResolverService) {}

  async execute(input: PlaySongInput): Promise<ResolvedSongTrack> {
    const validated = validateMusicQueryInput(input.song, input.artist);
    return this.musicResolver.resolveSong({
      query: validated.spotifyUrl ?? validated.query,
      artist: validated.artist,
    });
  }
}
