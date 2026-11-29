import { ValidationError } from '../../domain/errors/domain-error.js';
import type {
  GuildStructureContext,
  PlannedCategory,
  PlannedChannel,
  PlannedRole,
  StructurePlanner,
} from '../../domain/services/structure-planner.js';

export class FallbackStructurePlanner implements StructurePlanner {
  constructor(private readonly planners: StructurePlanner[]) {}

  planRoles(prompt: string, context: GuildStructureContext): Promise<PlannedRole[]> {
    return this.executeWithFallback((planner) => planner.planRoles(prompt, context));
  }

  planCategories(prompt: string, context: GuildStructureContext): Promise<PlannedCategory[]> {
    return this.executeWithFallback((planner) => planner.planCategories(prompt, context));
  }

  planChannels(prompt: string, context: GuildStructureContext): Promise<PlannedChannel[]> {
    return this.executeWithFallback((planner) => planner.planChannels(prompt, context));
  }

  pickChannelEmoji(
    name: string,
    kind: 'text' | 'voice' | 'announcement' | 'forum' | 'role',
  ): Promise<string | null> {
    return this.executeWithFallback((planner) =>
      planner.pickChannelEmoji ? planner.pickChannelEmoji(name, kind) : Promise.resolve(null),
    );
  }

  private async executeWithFallback<T>(run: (planner: StructurePlanner) => Promise<T>): Promise<T> {
    const errors: string[] = [];

    for (const planner of this.planners) {
      try {
        return await run(planner);
      } catch (error) {
        const reason = error instanceof Error ? error.message : 'Unknown error';
        errors.push(reason);
      }
    }

    throw new ValidationError(
      errors.join(' | ') || 'Semua provider AI gagal memproses deskripsi.',
    );
  }
}
