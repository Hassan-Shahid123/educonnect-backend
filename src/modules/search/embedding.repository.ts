import { eq } from 'drizzle-orm';
import { db, type DbOrTx } from '../../db/index.js';
import { post, type PostStatus, type PostType } from '../../db/schema/post.js';

export interface PostEmbeddingTarget {
  id: string;
  postType: PostType;
  status: PostStatus;
  title: string | null;
  body: string | null;
}

/** Loads the minimal post fields needed to generate and store a semantic embedding. */
export async function findPostForEmbedding(
  postId: string,
  executor: DbOrTx = db,
): Promise<PostEmbeddingTarget | null> {
  const [found] = await executor
    .select({
      id: post.id,
      postType: post.postType,
      status: post.status,
      title: post.title,
      body: post.body,
    })
    .from(post)
    .where(eq(post.id, postId))
    .limit(1);

  return found ?? null;
}

/** Persists a post's generated 768-dim embedding vector and model identifier. */
export async function updatePostEmbedding(
  postId: string,
  embedding: number[],
  model: string,
  executor: DbOrTx = db,
): Promise<void> {
  await executor
    .update(post)
    .set({
      embedding,
      embeddingModel: model,
    })
    .where(eq(post.id, postId));
}
