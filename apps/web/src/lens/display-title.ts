// A CMS variable in the title position is still a template, even if the site name was filled in.
// Keep prose which mentions these tokens, and leave the original published objects untouched.
export function isTitleTemplate(title: string): boolean {
  return /^\s*(?:%%(?:title|post_title|page_title|seo_title)%%|\{\{\s*(?:post|page)\.title\s*\}\})(?=\s*(?:$|[-|:–—]|%%sep%%))/iu.test(title);
}
