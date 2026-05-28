import {
  ApiEndpoint,
  type DecrementRequest,
  type DecrementResponse,
  type IncrementRequest,
  type IncrementResponse,
  type InitResponse,
} from "../shared/api.ts";
import { navigateTo } from "@devvit/web/client";

const counterValueElement = document.getElementById(
  "counter-value",
) as HTMLSpanElement;
const incrementButton = document.getElementById(
  "increment-button",
) as HTMLButtonElement;
const decrementButton = document.getElementById(
  "decrement-button",
) as HTMLButtonElement;

const docsLink = document.getElementById("docs-link") as HTMLDivElement;
const playtestLink = document.getElementById("playtest-link") as HTMLDivElement;
const discordLink = document.getElementById("discord-link") as HTMLDivElement;

docsLink.addEventListener("click", () => {
  navigateTo("https://developers.reddit.com/docs");
});

playtestLink.addEventListener("click", () => {
  navigateTo("https://www.reddit.com/r/Devvit");
});

discordLink.addEventListener("click", () => {
  navigateTo("https://discord.com/invite/R7yu2wh9Qz");
});

const titleElement = document.getElementById("title") as HTMLHeadingElement;
const descriptionElement = document.querySelector(
  ".description",
) as HTMLParagraphElement;
const contentElement = document.querySelector(".content") as HTMLDivElement;
const appElement = document.body;

let currentPostId: string | null = null;
const incrementAmount = 1;
const decrementAmount = 1;
type Theme = "light" | "dark";

const questionInput = document.createElement("input");
questionInput.type = "text";
questionInput.placeholder = "Enter your question";
questionInput.ariaLabel = "Enter your question";
questionInput.style.padding = "8px 10px";
questionInput.style.border = "1px solid #c9d1d9";
questionInput.style.borderRadius = "4px";
questionInput.style.width = "min(280px, 80vw)";

const checkSimilarityButton = document.createElement("button");
checkSimilarityButton.type = "button";
checkSimilarityButton.textContent = "Check Similarity";
checkSimilarityButton.style.backgroundColor = "#d93900";
checkSimilarityButton.style.color = "#ffffff";
checkSimilarityButton.style.border = "none";
checkSimilarityButton.style.borderRadius = "4px";
checkSimilarityButton.style.cursor = "pointer";
checkSimilarityButton.style.padding = "8px 12px";

const themeToggleButton = document.createElement("button");
themeToggleButton.type = "button";
themeToggleButton.style.position = "absolute";
themeToggleButton.style.top = "12px";
themeToggleButton.style.right = "12px";
themeToggleButton.style.border = "1px solid transparent";
themeToggleButton.style.borderRadius = "999px";
themeToggleButton.style.cursor = "pointer";
themeToggleButton.style.fontSize = "0.85rem";
themeToggleButton.style.padding = "6px 10px";

contentElement.append(questionInput, checkSimilarityButton);
appElement.append(themeToggleButton);

let currentTheme: Theme =
  localStorage.getItem("duplicate-detector-theme") === "dark"
    ? "dark"
    : "light";

function applyTheme(theme: Theme) {
  const isDark = theme === "dark";
  const backgroundColor = isDark ? "#111827" : "#ffffff";
  const textColor = isDark ? "#f9fafb" : "#000000";
  const mutedTextColor = isDark ? "#cbd5e1" : "#5c6c74";
  const inputBackgroundColor = isDark ? "#1f2937" : "#ffffff";
  const inputBorderColor = isDark ? "#4b5563" : "#c9d1d9";
  const secondaryButtonColor = isDark ? "#f97316" : "#d93900";

  appElement.style.backgroundColor = backgroundColor;
  appElement.style.color = textColor;
  titleElement.style.color = textColor;
  counterValueElement.style.color = textColor;

  for (const element of [docsLink, playtestLink, discordLink]) {
    element.style.color = mutedTextColor;
  }

  questionInput.style.backgroundColor = inputBackgroundColor;
  questionInput.style.borderColor = inputBorderColor;
  questionInput.style.color = textColor;

  checkSimilarityButton.style.backgroundColor = secondaryButtonColor;

  for (const button of [incrementButton, decrementButton]) {
    button.style.backgroundColor = secondaryButtonColor;
    button.style.color = "#ffffff";
  }

  themeToggleButton.textContent = isDark ? "Light" : "Dark";
  themeToggleButton.style.backgroundColor = isDark ? "#374151" : "#f3f4f6";
  themeToggleButton.style.borderColor = isDark ? "#6b7280" : "#d1d5db";
  themeToggleButton.style.color = textColor;
}

function toggleTheme() {
  currentTheme = currentTheme === "dark" ? "light" : "dark";
  localStorage.setItem("duplicate-detector-theme", currentTheme);
  applyTheme(currentTheme);
}

applyTheme(currentTheme);

function getConfidenceLabel(similarity: number): string {
  if (similarity >= 85) {
    return "High duplicate risk";
  }
  if (similarity >= 65) {
    return "Possible duplicate";
  }
  return "Looks unique";
}

function getConfidenceColor(similarity: number): string {
  if (similarity >= 85) {
    return "#b42318";
  }
  if (similarity >= 65) {
    return "#c2410c";
  }
  return "#137333";
}

function getRecommendedAction(similarity: number): string {
  if (similarity >= 85) {
    return "Recommended action: Redirect user to existing thread.";
  }
  if (similarity >= 65) {
    return "Recommended action: Manual moderator review suggested.";
  }
  return "Recommended action: No duplicate concern detected.";
}

function displayDuplicateStatus(data: InitResponse) {
  descriptionElement.replaceChildren();
  descriptionElement.style.color = getConfidenceColor(data.similarity);
  descriptionElement.style.maxWidth = "min(320px, 86vw)";
  descriptionElement.style.lineHeight = "1.4";

  const labelElement = document.createElement("strong");
  labelElement.textContent = getConfidenceLabel(data.similarity);

  descriptionElement.append(
    labelElement,
    document.createElement("br"),
    getRecommendedAction(data.similarity),
    document.createElement("br"),
    `Matched: ${data.matchedTitle ?? "No close match"}`,
    document.createElement("br"),
    `Similarity: ${Math.round(data.similarity)}%`,
  );
}

async function fetchInitialCount() {
  try {
    const response = await fetch(ApiEndpoint.Init);
    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }
    const data = (await response.json()) as InitResponse;
    if (data.type === "init") {
      counterValueElement.textContent = data.count.toString();
      currentPostId = data.postId; // Store postId for later use
      displayDuplicateStatus(data);
      titleElement.textContent = `Hey ${data.username} 👋`;
    } else {
      console.error(`Invalid response type from ${ApiEndpoint.Init}`, data);
      counterValueElement.textContent = "Error";
    }
  } catch (error) {
    console.error("Error fetching initial count:", error);
    counterValueElement.textContent = "Error";
  }
}

async function checkSimilarity() {
  const question = questionInput.value.trim();
  if (!question) {
    descriptionElement.textContent = "Enter your question";
    return;
  }

  try {
    const response = await fetch(ApiEndpoint.Init, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ question }),
    });
    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }

    const data = (await response.json()) as InitResponse;
    if (data.type === "init") {
      counterValueElement.textContent = data.count.toString();
      currentPostId = data.postId;
      displayDuplicateStatus(data);
    } else {
      console.error(`Invalid response type from ${ApiEndpoint.Init}`, data);
      descriptionElement.textContent = "Error checking similarity";
    }
  } catch (error) {
    console.error("Error checking similarity:", error);
    descriptionElement.textContent = "Error checking similarity";
  }
}

async function updateCounter(action: "increment" | "decrement", amount = 1) {
  if (!currentPostId) {
    console.error("Cannot update counter: postId is not initialized.");
    // Optionally, you could try to re-initialize or show an error to the user.
    return;
  }

  const body =
    action === "increment"
      ? JSON.stringify({ amount } satisfies IncrementRequest)
      : JSON.stringify({ amount } satisfies DecrementRequest);
  try {
    const response = await fetch(
      action === "increment" ? ApiEndpoint.Increment : ApiEndpoint.Decrement,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        // The server uses request context for post ID; amount comes from the body.
        body,
      },
    );
    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }
    const data = (await response.json()) as
      | IncrementResponse
      | DecrementResponse;
    counterValueElement.textContent = data.count.toString();
  } catch (error) {
    console.error(`Error ${action}ing count:`, error);
    // Optionally, display an error message to the user in the UI
  }
}

incrementButton.addEventListener("click", () =>
  updateCounter("increment", incrementAmount),
);
decrementButton.addEventListener("click", () =>
  updateCounter("decrement", decrementAmount),
);
checkSimilarityButton.addEventListener("click", checkSimilarity);
themeToggleButton.addEventListener("click", toggleTheme);

// Fetch the initial count when the page loads
fetchInitialCount();
