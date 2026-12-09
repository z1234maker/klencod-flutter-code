import { and, desc, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { listings } from "../drizzle/schema";
import { getDb } from "./db";
import {
  getSessionCookieName,
  getSessionCookieOptions,
} from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { protectedProcedure, publicProcedure, router } from "./_core/trpc";

const listingFieldShape = z.object({
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().max(5000),
  category: z.string().trim().min(1).max(80),
  mode: z.enum(["sale", "swap"]),
  price: z.string().regex(/^\d{1,10}(?:\.\d{1,2})?$/).nullable(),
  neighborhood: z.string().trim().min(1).max(120),
});

const validateListing = (value: z.infer<typeof listingFieldShape>, context: z.RefinementCtx) => {
  if (value.mode === "sale" && value.price === null) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["price"], message: "A sale listing needs a price." });
  }
  if (value.mode === "swap" && value.price !== null) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["price"], message: "A swap listing cannot have a sale price." });
  }
};

const listingFields = listingFieldShape.superRefine(validateListing);

async function requireDatabase() {
  const db = await getDb();
  if (!db) {
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Marketplace database is unavailable." });
  }
  return db;
}

export const appRouter = router({
  // if you need to use socket.io, read and register route in server/_core/index.ts, all api should start with '/api/' so that the gateway can route correctly
  system: systemRouter,
  auth: router({
    me: publicProcedure.query((opts) => opts.ctx.user),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(getSessionCookieName(ctx.req), {
        ...cookieOptions,
        maxAge: -1,
      });
      return {
        success: true,
      } as const;
    }),
  }),

  market: router({
    list: publicProcedure.query(async () => {
      const db = await requireDatabase();
      return db.select().from(listings)
        .where(eq(listings.status, "active"))
        .orderBy(desc(listings.createdAt));
    }),

    mine: protectedProcedure.query(async ({ ctx }) => {
      const db = await requireDatabase();
      return db.select().from(listings)
        .where(eq(listings.ownerUserId, ctx.user.id))
        .orderBy(desc(listings.createdAt));
    }),

    create: protectedProcedure.input(listingFields).mutation(async ({ ctx, input }) => {
      const db = await requireDatabase();
      const [inserted] = await db.insert(listings).values({
        ...input,
        ownerUserId: ctx.user.id,
        status: "active",
      }).$returningId();
      const [created] = await db.select().from(listings).where(eq(listings.id, inserted.id)).limit(1);
      if (!created) {
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "The listing could not be loaded after creation." });
      }
      return created;
    }),

    update: protectedProcedure.input(listingFieldShape.extend({ id: z.number().int().positive() }).superRefine(validateListing)).mutation(async ({ ctx, input }) => {
      const db = await requireDatabase();
      const [existing] = await db.select({ id: listings.id }).from(listings)
        .where(and(eq(listings.id, input.id), eq(listings.ownerUserId, ctx.user.id)))
        .limit(1);
      if (!existing) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Listing not found." });
      }
      await db.update(listings).set({
        title: input.title,
        description: input.description,
        category: input.category,
        mode: input.mode,
        price: input.price,
        neighborhood: input.neighborhood,
      }).where(and(eq(listings.id, input.id), eq(listings.ownerUserId, ctx.user.id)));
      const [updated] = await db.select().from(listings).where(eq(listings.id, input.id)).limit(1);
      if (!updated) {
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "The listing could not be loaded after updating." });
      }
      return updated;
    }),

    archive: protectedProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
      const db = await requireDatabase();
      const [existing] = await db.select({ id: listings.id }).from(listings)
        .where(and(eq(listings.id, input.id), eq(listings.ownerUserId, ctx.user.id)))
        .limit(1);
      if (!existing) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Listing not found." });
      }
      await db.update(listings).set({ status: "archived" })
        .where(and(eq(listings.id, input.id), eq(listings.ownerUserId, ctx.user.id)));
      return { success: true as const };
    }),
  }),
});

export type AppRouter = typeof appRouter;
