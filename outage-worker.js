"use strict";
importScripts("placement.js");
self.onmessage = ({data:{jobs,fleet,base}}) => {
  for (const row of hostOutages(jobs,fleet,base)) self.postMessage(row);
};
