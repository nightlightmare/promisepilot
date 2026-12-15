// Search box: debounce the request.
import { debounceAsync } from "promisepilot";

const search = async (query) => {
  const response = await fetch(`/search?q=${query}`);
  return response.json();
};

export const debouncedSearch = debounceAsync(async (query) => search(query), 300);
