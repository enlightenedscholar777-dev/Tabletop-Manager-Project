const ALLOWED = ["pdf", "docx", "txt"];

const createBtn = document.getElementById("createBtn");
const modal = document.getElementById("createModal");
const closeBtn = document.getElementById("closeModal");

const uploadBtn = document.getElementById("uploadBtn");
const fileInput = document.getElementById("fileInput");
const status = document.getElementById("uploadStatus");

// Pop-up 
createBtn.addEventListener("click", () => modal.showModal());
closeBtn.addEventListener("click", () => modal.close());

// Clicking the dark area outside the pop-up closes it
modal.addEventListener("click", (e) => {
  if (e.target === modal) modal.close();
});

// Upload
uploadBtn.addEventListener("click", () => fileInput.click());

fileInput.addEventListener("change", () => {
  const file = fileInput.files[0];
  if (!file) return;

  const ext = file.name.split(".").pop().toLowerCase();

  if (!ALLOWED.includes(ext)) {
    status.textContent = `"${file.name}" isn't allowed. Please choose a PDF, DOCX or TXT file.`;
    status.classList.add("error");
    fileInput.value = ""; // clear the rejected file
    return;
  }

  status.textContent = `Selected: ${file.name}`;
  status.classList.remove("error");
});