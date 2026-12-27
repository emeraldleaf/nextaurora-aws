// CloudFront runs this before it looks for a page.
//
// The store is one page, and its own code decides what to show for an address such as /orders.
// The bucket has no file with that name, so without this the visitor would get an error from S3.
// Names with a dot, such as /assets/index.js, are real files and stay as they are.
function handler(event) {
  var request = event.request;
  if (!request.uri.split('/').pop().includes('.')) {
    request.uri = '/index.html';
  }
  return request;
}
