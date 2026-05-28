import type { IncomingMessage, ServerResponse } from "node:http";
import { context, reddit, redis } from "@devvit/web/server";
import type {
  PartialJsonValue,
  TriggerResponse,
  UiResponse,
} from "@devvit/web/shared";
import {
  ApiEndpoint,
  type DecrementRequest,
  type DecrementResponse,
  type IncrementRequest,
  type IncrementResponse,
  type InitResponse,
} from "../shared/api.ts";
import { once } from "node:events";

export async function serverOnRequest(
  req: IncomingMessage,
  rsp: ServerResponse,
): Promise<void> {
  try {
    await onRequest(req, rsp);
  } catch (err) {
    const msg = `server error; ${err instanceof Error ? err.stack : err}`;
    console.error(msg);
    writeJSON<ErrorResponse>(500, { error: msg, status: 500 }, rsp);
  }
}

async function onRequest(
  req: IncomingMessage,
  rsp: ServerResponse,
): Promise<void> {
  const url = req.url;

  if (!url || url === "/") {
    writeJSON<ErrorResponse>(404, { error: "not found", status: 404 }, rsp);
    return;
  }

  const endpoint = url as ApiEndpoint;

  let body: ApiResponse | UiResponse | ErrorResponse;
  switch (endpoint) {
    case ApiEndpoint.Init:
      body = await onInit(req);
      break;
    case ApiEndpoint.Increment:
      body = await onIncrement(req);
      break;
    case ApiEndpoint.Decrement:
      body = await onDecrement(req);
      break;
    case ApiEndpoint.OnPostCreate:
      body = await onMenuNewPost();
      break;
    case ApiEndpoint.OnAppInstall:
      body = await onAppInstall();
      break;
    default:
      endpoint satisfies never;
      body = { error: "not found", status: 404 };
      break;
  }

  writeJSON<PartialJsonValue>("status" in body ? body.status : 200, body, rsp);
}

type ApiResponse = InitResponse | IncrementResponse | DecrementResponse;

type ErrorResponse = {
  error: string;
  status: number;
};

type QuestionCheckRequest = {
  question?: string;
};

function getPostId(): string {
  if (!context.postId) {
    throw Error("no post ID");
  }
  return context.postId;
}

function getPostCountKey(postId: string): string {
  return `count:${postId}`;
}

function getQuestionTitleKey(postId: string): string {
  return `question_title:${postId}`;
}

const stopWords = new Set([
  "how",
  "can",
  "do",
  "i",
  "to",
  "a",
  "an",
  "the",
  "is",
  "are",
  "of",
  "for",
]);

const abbreviations = new Map([
  ["ppl", "people"],
  ["u", "you"],
  ["ur", "your"],
  ["pls", "please"],
  ["py", "python"],
]);

const synonyms = new Map([
  ["learn", ["study", "start", "begin"]],
  ["start", ["learn", "begin"]],
  ["begin", ["start", "learn"]],
  ["best", ["good", "better"]],
  ["way", ["method", "approach"]],
]);

function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^\w\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .map((word) => abbreviations.get(word) ?? word)
    .filter((word) => word && !stopWords.has(word))
    .join(" ");
}

function getUniqueWords(text: string): Set<string> {
  const normalizedTitle = normalizeTitle(text);
  const words = new Set(normalizedTitle ? normalizedTitle.split(" ") : []);

  for (const word of [...words]) {
    for (const synonym of synonyms.get(word) ?? []) {
      words.add(synonym);
    }
  }

  return words;
}

function getSimilarityPercent(left: string, right: string): number {
  const leftWords = getUniqueWords(left);
  const rightWords = getUniqueWords(right);
  const unionWords = new Set([...leftWords, ...rightWords]);

  let intersectionSize = 0;
  for (const word of leftWords) {
    if (rightWords.has(word)) {
      intersectionSize += 1;
    }
  }

  const keywordScore = unionWords.size
    ? intersectionSize / unionWords.size
    : 0;
  const normalizedLeft = normalizeTitle(left);
  const normalizedRight = normalizeTitle(right);
  const maxLength = Math.max(normalizedLeft.length, normalizedRight.length);
  const levenshteinScore = maxLength
    ? 1 - getLevenshteinDistance(normalizedLeft, normalizedRight) / maxLength
    : 0;

  return (0.6 * keywordScore + 0.4 * levenshteinScore) * 100;
}

function getLevenshteinDistance(left: string, right: string): number {
  const previousRow = Array.from({ length: right.length + 1 }, (_, i) => i);

  for (let leftIndex = 0; leftIndex < left.length; leftIndex += 1) {
    const currentRow = [leftIndex + 1];

    for (let rightIndex = 0; rightIndex < right.length; rightIndex += 1) {
      const insertCost = (currentRow[rightIndex] ?? 0) + 1;
      const deleteCost = (previousRow[rightIndex + 1] ?? 0) + 1;
      const replaceCost =
        (previousRow[rightIndex] ?? 0) +
        (left[leftIndex] === right[rightIndex] ? 0 : 1);

      currentRow.push(Math.min(insertCost, deleteCost, replaceCost));
    }

    previousRow.splice(0, previousRow.length, ...currentRow);
  }

  return previousRow[right.length] ?? 0;
}

async function getRepeatedQuestionResult(
  postId: string,
  title: string,
): Promise<Pick<InitResponse, "similarity" | "matchedTitle" | "isDuplicate">> {
  const subreddit = await reddit.getCurrentSubreddit();
  const recentPosts = await reddit
    .getNewPosts({ subredditName: subreddit.name })
    .get(20);

  // Temporary debug code for duplicate detection.
  console.log(`[duplicate-debug] Current post title: ${title}`);
  console.log(
    `[duplicate-debug] Number of subreddit posts fetched: ${recentPosts.length}`,
  );
  console.log(
    "[duplicate-debug] Titles of fetched posts:",
    recentPosts.map((recentPost) => recentPost.title),
  );

  let similarity = 0;
  let matchedTitle: string | undefined;

  for (const recentPost of recentPosts) {
    if (recentPost.id === postId) {
      continue;
    }

    const currentSimilarity = getSimilarityPercent(title, recentPost.title);
    // Temporary debug code for duplicate detection.
    console.log(
      `[duplicate-debug] Similarity ${currentSimilarity}% for compared title: ${recentPost.title}`,
    );
    if (currentSimilarity > similarity) {
      similarity = currentSimilarity;
      matchedTitle = recentPost.title;
    }
  }

  await redis.set(getQuestionTitleKey(postId), title);
  await redis.zAdd("question_titles", { member: postId, score: Date.now() });

  // Temporary debug code for duplicate detection.
  console.log(`[duplicate-debug] Highest similarity found: ${similarity}%`);
  console.log(`[duplicate-debug] matchedTitle: ${matchedTitle ?? "none"}`);
  console.log(`[duplicate-debug] isDuplicate: ${similarity >= 65}`);

  return {
    similarity,
    matchedTitle,
    isDuplicate: similarity >= 65,
  };
}

async function onInit(req: IncomingMessage): Promise<InitResponse> {
  const postId = getPostId();
  const questionRequest =
    req.method === "POST"
      ? await readJSON<QuestionCheckRequest>(req).catch(
          (): QuestionCheckRequest => ({}),
        )
      : {};
  const question = questionRequest.question ?? "";
  const repeatedQuestionResult = question.trim()
    ? await getRepeatedQuestionResult(postId, question)
    : { similarity: 0, matchedTitle: undefined, isDuplicate: false };
  const count = Number((await redis.get(getPostCountKey(postId))) ?? 0);
  return {
    type: "init",
    postId,
    count,
    username: context.username ?? "user",
    ...repeatedQuestionResult,
  };
}

async function onIncrement(req: IncomingMessage): Promise<IncrementResponse> {
  const postId = getPostId();
  const { amount } = await readJSON<IncrementRequest>(req).catch(() => ({
    amount: 1,
  }));
  const incrementBy = Number.isFinite(amount) ? amount : 1;
  const count = await redis.incrBy(getPostCountKey(postId), incrementBy);
  return {
    type: "increment",
    postId,
    count,
  };
}

async function onDecrement(req: IncomingMessage): Promise<DecrementResponse> {
  const postId = getPostId();
  const { amount } = await readJSON<DecrementRequest>(req).catch(() => ({
    amount: 1,
  }));
  const parsedAmount = typeof amount === "number" ? amount : Number(amount);
  const decrementBy = Number.isFinite(parsedAmount) ? parsedAmount : 1;
  const count = Number(
    await redis.incrBy(getPostCountKey(postId), -decrementBy),
  );
  return {
    type: "decrement",
    postId,
    count,
  };
}

async function onMenuNewPost(): Promise<UiResponse> {
  const post = await reddit.submitCustomPost({ title: context.appName });
  return {
    showToast: { text: `Post ${post.id} created.`, appearance: "success" },
    navigateTo: post.url,
  };
}

async function onAppInstall(): Promise<TriggerResponse> {
  await reddit.submitCustomPost({
    title: "myfirstmodtool",
  });

  return {};
}

function writeJSON<T extends PartialJsonValue>(
  status: number,
  json: Readonly<T>,
  rsp: ServerResponse,
): void {
  const body = JSON.stringify(json);
  const len = Buffer.byteLength(body);
  rsp.writeHead(status, {
    "Content-Length": len,
    "Content-Type": "application/json",
  });
  rsp.end(body);
}

async function readJSON<T>(req: IncomingMessage): Promise<T> {
  const chunks: Uint8Array[] = [];
  req.on("data", (chunk) => chunks.push(chunk));
  await once(req, "end");
  return JSON.parse(`${Buffer.concat(chunks)}`);
}
