#!/bin/bash
# Manually push a problem event to Dynatrace API
# Dynatrace converts it to a Problem → fires Workflow → AutoFix webhook → PR

# Load from .env if present
if [ -f "$(dirname "$0")/.env" ]; then
  set -a && source "$(dirname "$0")/.env" && set +a
fi

DT_ENV="${DYNATRACE_ENV_ID:-rpa23128}"
DT_TOKEN="${DYNATRACE_API_TOKEN:?Set DYNATRACE_API_TOKEN in .env or environment}"
DT_URL="https://${DT_ENV}.live.dynatrace.com"

echo "Pushing problem event to Dynatrace..."

curl -s -X POST "${DT_URL}/api/v2/events/ingest" \
  -H "Authorization: Api-Token ${DT_TOKEN}" \
  -H "Content-Type: application/json" \
  -d '{
    "eventType": "ERROR_EVENT",
    "title": "NullReferenceException in UserService",
    "startTime": '"$(date +%s%3N)"',
    "endTime": '"$(( $(date +%s%3N) + 60000 ))"',
    "properties": {
      "stackTrace": "System.NullReferenceException: Object reference not set to an instance of an object.\n   at DotnetBuggyApi.Services.UserService.GetUserEmail(Int32 userId) in src/Services/UserService.cs:line 22\n   at DotnetBuggyApi.Controllers.UserController.GetEmail(Int32 id) in src/Controllers/UserController.cs:line 12",
      "exceptionType": "System.NullReferenceException",
      "filePath": "src/Services/UserService.cs",
      "lineNumber": "22",
      "app": "dotnet-buggy-api"
    },
    "entitySelector": "type(HOST)"
  }'

echo ""
echo "Done! Check Dynatrace Problems section in 1-2 minutes."
