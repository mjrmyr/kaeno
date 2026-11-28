const access = document.querySelector("#access");
const token = document.querySelector("#token");
const status = document.querySelector("#status");
const providers = document.querySelector("#providers");
const login = document.querySelector("#login");
const events = document.querySelector("#events");
const prompt = document.querySelector("#prompt");
const cancel = document.querySelector("#cancel");
let active;

async function request(path, method = "GET", body) {
  const headers = {};
  if (token.value) {
    headers.authorization = `Bearer ${token.value}`;
  }
  if (body !== undefined) {
    headers["content-type"] = "application/json";
  }
  const response = await fetch(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "error",
  });
  const result = await response.json();
  if (!response.ok) {
    throw new Error(result.error || "Request failed");
  }
  return result;
}

function button(label, action) {
  const control = document.createElement("button");
  control.type = "button";
  control.textContent = label;
  control.addEventListener("click", async () => {
    control.disabled = true;
    try {
      await action();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      control.disabled = false;
    }
  });
  return control;
}

async function loadProviders() {
  const entries = await request("./v1/providers");
  providers.replaceChildren();
  for (const provider of entries) {
    const row = document.createElement("li");
    row.append(
      `${provider.name} (${provider.id}) — ${provider.stored ? `stored ${provider.stored === "oauth" ? "sign-in" : "API key"}` : "no stored credential"} `,
    );
    const path = `./v1/providers/${encodeURIComponent(provider.id)}`;
    for (const method of provider.methods) {
      row.append(
        button(method.label, () => connect(path, method.type)),
        " ",
      );
    }
    if (provider.stored) {
      row.append(
        button("Remove stored credential", async () => {
          if (
            !window.confirm(
              `Remove Kaeno's stored credential for ${provider.name}?`,
            )
          ) {
            return;
          }
          await request(`${path}/credential`, "DELETE");
          await loadProviders();
          status.textContent = "Stored credential removed.";
        }),
      );
    }
    providers.append(row);
  }
}

function link(label, url) {
  const target = new URL(url);
  if (target.protocol !== "https:") {
    return document.createTextNode(label);
  }
  const anchor = document.createElement("a");
  anchor.textContent = label;
  anchor.href = target.href;
  anchor.target = "_blank";
  anchor.rel = "noopener noreferrer";
  return anchor;
}

function showEvents(updates) {
  events.replaceChildren();
  for (const update of updates) {
    const line = document.createElement("p");
    if (update.type === "auth_url") {
      line.append(
        link("Open provider sign-in", update.url),
        ` ${update.instructions ?? ""}`,
      );
    } else if (update.type === "device_code") {
      line.append(
        link("Open device verification", update.verificationUri),
        ` and enter ${update.userCode}`,
      );
    } else {
      line.append(update.message);
      for (const entry of update.links ?? []) {
        line.append(" ", link(entry.label ?? entry.url, entry.url));
      }
    }
    events.append(line);
  }
}

function showPrompt(path, question) {
  prompt.replaceChildren();
  prompt.onsubmit = null;
  if (!question) {
    return;
  }
  const label = document.createElement("label");
  label.textContent = `${question.message} `;
  let input;
  if (question.type === "select") {
    input = document.createElement("select");
    for (const choice of question.options) {
      input.add(new Option(choice.label, choice.id));
    }
  } else {
    input = document.createElement("input");
    input.type = question.type === "text" ? "text" : "password";
    input.placeholder = question.placeholder ?? "";
    input.required = true;
    input.maxLength = 16_384;
  }
  label.append(input);
  const submit = document.createElement("button");
  submit.textContent = "Continue";
  prompt.append(label, submit);
  prompt.onsubmit = async (event) => {
    event.preventDefault();
    submit.disabled = true;
    const value = input.value;
    if (question.type !== "select") {
      input.value = "";
    }
    try {
      await request(`${path}/answer`, "POST", { promptId: question.id, value });
    } catch (error) {
      status.textContent = error.message;
      submit.disabled = false;
    }
  };
}

async function connect(path, type) {
  if (active) {
    throw new Error("Finish or cancel the current sign-in first");
  }
  const attempt = {};
  active = attempt;
  let lastEvents;
  let lastPrompt;
  try {
    const { id } = await request(`${path}/login`, "POST", { type });
    attempt.path = `./v1/provider-logins/${id}`;
    status.textContent = "Sign-in in progress…";
    login.hidden = false;
    for (;;) {
      const state = await request(attempt.path);
      if (state.status !== "pending") {
        await loadProviders();
        status.textContent = {
          connected: "Provider connected.",
          failed: "Sign-in failed. Try again.",
          cancelled: "Sign-in cancelled.",
        }[state.status];
        return;
      }
      const eventState = JSON.stringify(state.events);
      if (eventState !== lastEvents) {
        showEvents(state.events);
        lastEvents = eventState;
      }
      if (state.prompt?.id !== lastPrompt) {
        showPrompt(attempt.path, state.prompt);
        lastPrompt = state.prompt?.id;
      }
      await new Promise((resolve) => setTimeout(resolve, 750));
    }
  } finally {
    active = undefined;
    login.hidden = true;
    showEvents([]);
    showPrompt();
  }
}

cancel.addEventListener("click", async () => {
  if (!active?.path) {
    return;
  }
  try {
    await request(active.path, "DELETE");
  } catch (error) {
    status.textContent = error.message;
  }
});

access.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!active) {
    void refresh();
  }
});

async function refresh() {
  try {
    await loadProviders();
    status.textContent = "";
  } catch (error) {
    providers.replaceChildren();
    status.textContent = error.message;
  }
}

void refresh();
