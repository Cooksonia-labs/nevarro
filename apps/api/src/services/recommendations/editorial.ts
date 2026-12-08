import type { PrismaClient } from '@prisma/client';

export interface EditorialDependencies {
  prisma: PrismaClient;
}

export interface EditorialPickInput {
  senderId: string;
  blurb: string;
  position?: number;
  isActive?: boolean;
}

export interface EditorialPickView {
  id: string;
  senderId: string;
  blurb: string;
  isActive: boolean;
  position: number;
  createdAt: string;
  updatedAt: string;
  sender: {
    id: string;
    fromName: string;
    fromEmail: string;
    domain: string;
    category: string | null;
  };
}

export class EditorialPickNotFoundError extends Error {
  constructor() {
    super('Editorial pick not found');
    this.name = 'EditorialPickNotFoundError';
  }
}

export class SenderNotFoundError extends Error {
  constructor() {
    super('Sender not found');
    this.name = 'SenderNotFoundError';
  }
}

function toView(row: {
  id: string;
  senderId: string;
  blurb: string;
  isActive: boolean;
  position: number;
  createdAt: Date;
  updatedAt: Date;
  sender: {
    id: string;
    fromName: string;
    fromEmail: string;
    domain: string;
    category: string | null;
  };
}): EditorialPickView {
  return {
    id: row.id,
    senderId: row.senderId,
    blurb: row.blurb,
    isActive: row.isActive,
    position: row.position,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    sender: row.sender,
  };
}

export async function listEditorialPicks(
  deps: EditorialDependencies,
  opts: { onlyActive?: boolean } = {},
): Promise<EditorialPickView[]> {
  const rows = await deps.prisma.editorialPick.findMany({
    ...(opts.onlyActive ? { where: { isActive: true } } : {}),
    orderBy: [{ position: 'asc' }, { createdAt: 'desc' }],
    select: {
      id: true,
      senderId: true,
      blurb: true,
      isActive: true,
      position: true,
      createdAt: true,
      updatedAt: true,
      sender: {
        select: {
          id: true,
          fromName: true,
          fromEmail: true,
          domain: true,
          category: true,
        },
      },
    },
  });
  return rows.map(toView);
}

export async function createEditorialPick(
  deps: EditorialDependencies,
  createdById: string,
  input: EditorialPickInput,
): Promise<EditorialPickView> {
  const sender = await deps.prisma.newsletterSender.findUnique({
    where: { id: input.senderId },
    select: { id: true },
  });
  if (!sender) throw new SenderNotFoundError();

  const row = await deps.prisma.editorialPick.create({
    data: {
      senderId: input.senderId,
      createdById,
      blurb: input.blurb,
      position: input.position ?? 0,
      isActive: input.isActive ?? true,
    },
    select: {
      id: true,
      senderId: true,
      blurb: true,
      isActive: true,
      position: true,
      createdAt: true,
      updatedAt: true,
      sender: {
        select: {
          id: true,
          fromName: true,
          fromEmail: true,
          domain: true,
          category: true,
        },
      },
    },
  });
  return toView(row);
}

export async function updateEditorialPick(
  deps: EditorialDependencies,
  id: string,
  input: Partial<Pick<EditorialPickInput, 'blurb' | 'position' | 'isActive'>>,
): Promise<EditorialPickView> {
  try {
    const row = await deps.prisma.editorialPick.update({
      where: { id },
      data: {
        ...(input.blurb !== undefined ? { blurb: input.blurb } : {}),
        ...(input.position !== undefined ? { position: input.position } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
      select: {
        id: true,
        senderId: true,
        blurb: true,
        isActive: true,
        position: true,
        createdAt: true,
        updatedAt: true,
        sender: {
          select: {
            id: true,
            fromName: true,
            fromEmail: true,
            domain: true,
            category: true,
          },
        },
      },
    });
    return toView(row);
  } catch {
    throw new EditorialPickNotFoundError();
  }
}

export async function deleteEditorialPick(deps: EditorialDependencies, id: string): Promise<void> {
  try {
    await deps.prisma.editorialPick.delete({ where: { id } });
  } catch {
    throw new EditorialPickNotFoundError();
  }
}
