export interface ResolvedSongTrack {
  title: string;
  artist: string;
  album: string | null;
  coverUrl: string | null;
  spotifyUrl: string | null;
  durationSec: number | null;
  lyrics: string | null;
  audioBuffer: Uint8Array | null;
  audioFileName: string | null;
  audioContentType: string | null;
  audioNote: string | null;
}

export interface MusicResolverService {
  resolveSong(params: {
    query: string;
    artist: string | null;
  }): Promise<ResolvedSongTrack>;
}
