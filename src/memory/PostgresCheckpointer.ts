
export async function createPostgresCheckpointer() {
  const databaseUrl = process.env.DATABASE_URL;

  if (!databaseUrl) {
    throw new Error(
      "DATABASE_URL is required when MEMORY_MODE is 'postgres'",
    );
  }

  const { PostgresSaver } = await import(
    '@langchain/langgraph-checkpoint-postgres'
  );

  const checkpointer = PostgresSaver.fromConnString(databaseUrl);

  await checkpointer.setup();

  return checkpointer;
}
