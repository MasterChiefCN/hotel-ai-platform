import type { Prisma } from '@prisma/client';
import { videoProfilesSchema } from '../../contracts/src/video-schemas';
import {
  textVideoOptions,
  videoOptionsForTool,
  videoProtocols,
  type GlobalVideoModel,
  type VideoProfile,
} from '../../contracts/src/video-tools';
import type { ModelDatabase } from './settings';

const videoRoutes = {
  where: {
    enabled: true,
    providerModel: {
      available: true,
      enabled: true,
      protocol: { in: [...videoProtocols] },
      provider: { enabled: true, archivedAt: null, encryptionKeyVersion: 1 },
    },
  },
  include: { providerModel: { include: { provider: true } } },
  orderBy: [{ priority: 'asc' }, { id: 'asc' }],
  take: 1,
} satisfies Prisma.PlatformModel$routesArgs;

function activeRoute(model: { routes: Array<Prisma.ModelRouteGetPayload<typeof videoRoutes>> }) {
  const route = model.routes[0];
  if (
    !route ||
    !Array.isArray(route.providerModel.capabilities) ||
    !route.providerModel.capabilities.includes('video-generation')
  )
    return null;
  const profiles = videoProfilesSchema.safeParse(route.providerModel.videoProfiles);
  return profiles.success && profiles.data.length ? { route, profiles: profiles.data } : null;
}

export async function videoModelRoute(db: ModelDatabase, id: string | null) {
  if (!id) return null;
  const model = await db.platformModel.findFirst({
    where: { id, kind: 'video-generation', enabled: true },
    include: { routes: videoRoutes },
  });
  if (!model) return null;
  const active = activeRoute(model);
  return active ? { model, ...active } : null;
}

function toolOptions(profiles: VideoProfile[]): GlobalVideoModel['tools'] {
  return {
    prompt: videoOptionsForTool('prompt', profiles),
    room: videoOptionsForTool('room', profiles),
    highlights: videoOptionsForTool('highlights', profiles),
  };
}

export async function availableVideoModels(db: ModelDatabase): Promise<GlobalVideoModel[]> {
  const models = await db.platformModel.findMany({
    where: { kind: 'video-generation', enabled: true },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    include: { routes: videoRoutes },
  });
  return models.flatMap((model) => {
    const active = activeRoute(model);
    return active
      ? [
          {
            id: model.id,
            name: model.name,
            tools: toolOptions(active.profiles),
            textOptions: textVideoOptions(active.profiles),
          },
        ]
      : [];
  });
}
