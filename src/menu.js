const menuBtn = document.querySelector(".menu-btn");
const dropdown = document.getElementById("dropdownMenu");

menuBtn.addEventListener("click", () => {
  dropdown.classList.toggle("show");
});

// Close the menu when clicking outside of it
document.addEventListener("click", (e) => {
  if (!e.target.closest(".menu-container")) {
    dropdown.classList.remove("show");
  }
});