// Search box: debounce the request.
import pDebounce from "p-debounce";

const search = async (query) => {
  const response = await fetch(`/search?q=${query}`);
  return response.json();
};

export const debouncedSearch = pDebounce(async (query) => search(query), 300);
