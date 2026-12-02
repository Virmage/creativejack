"""Start and discover the existing JACKCITY instance through a stable URL."""
import json
import os
import re
import time
from urllib.request import Request, urlopen
from uuid import UUID

import boto3
from botocore.exceptions import ClientError

ec2 = boto3.client("ec2")
ssm = boto3.client("ssm")
INSTANCE = os.environ["INSTANCE"]
DOCUMENT = os.environ["DOCUMENT"]
PRIMARY = os.environ.get("PRIMARY_INSTANCE", "")
ORIGIN = "https://creativejack.xyz"
USER_AGENT = "JACKCITY-Wake/1.0"
PREFIX = "jackcity:"
QUICK_HOST = re.compile(r"https://[a-z0-9-]+\.trycloudflare\.com")
NAMED_HOST = re.compile(r"https://stream(?:-2)?\.creativejack\.xyz")
NAMED_ENDPOINT = os.environ.get("NAMED_ENDPOINT", "")
IDLE_SECONDS = 15 * 60


def instance(instance_id=INSTANCE):
    return ec2.describe_instances(InstanceIds=[instance_id])["Reservations"][0]["Instances"][0]


def tag(**values):
    ec2.create_tags(Resources=[INSTANCE], Tags=[
        {"Key": PREFIX + key, "Value": str(value)} for key, value in values.items()
    ])


def tags_of(machine):
    return {item["Key"].removeprefix(PREFIX): item["Value"]
            for item in machine.get("Tags", []) if item["Key"].startswith(PREFIX)}


def valid_endpoint(endpoint):
    return bool(endpoint and (QUICK_HOST.fullmatch(endpoint) or NAMED_HOST.fullmatch(endpoint)))


def stream_health(endpoint):
    if not valid_endpoint(endpoint):
        return {}
    try:
        request = Request(endpoint + "/jackcity-health", headers={"User-Agent": USER_AGENT})
        with urlopen(request, timeout=3) as response:
            return json.load(response)
    except (OSError, ValueError):
        return {}


def discover(tags, now):
    endpoint = tags.get("endpoint")
    if NAMED_HOST.fullmatch(NAMED_ENDPOINT) and stream_health(NAMED_ENDPOINT).get("ready"):
        if endpoint != NAMED_ENDPOINT:
            tag(endpoint=NAMED_ENDPOINT)
        return NAMED_ENDPOINT, True
    if endpoint != NAMED_ENDPOINT and stream_health(endpoint).get("ready"):
        return endpoint, True
    command = tags.get("command")
    if command and now - int(tags.get("commandAt", "0")) < 90:
        try:
            result = ssm.get_command_invocation(CommandId=command, InstanceId=INSTANCE)
        except ssm.exceptions.InvocationDoesNotExist:
            return endpoint, False
        # A detached tunnel can be healthy even if its parent SSM invocation reports failure.
        match = QUICK_HOST.search(result.get("StandardOutputContent", ""))
        if match:
            candidate = match.group()
            if candidate != endpoint:
                tag(endpoint=candidate)
                if stream_health(candidate).get("ready"):
                    return candidate, True
            return candidate, False
        if result["Status"] in {"Pending", "InProgress", "Delayed"}:
            return endpoint, False
        if now - int(tags.get("commandAt", "0")) < 8:
            return endpoint, False
    try:
        result = ssm.send_command(InstanceIds=[INSTANCE], DocumentName=DOCUMENT,
                                  TimeoutSeconds=60)
    except ClientError as error:
        if error.response["Error"]["Code"] == "InvalidInstanceId":
            return endpoint, False
        raise
    tag(command=result["Command"]["CommandId"], commandAt=now)
    return endpoint, False


def first_in_primary_queue(body):
    if not isinstance(body, str) or len(body) > 256:
        return False
    try:
        ticket = json.loads(body)["ticket"]
        if not isinstance(ticket, str) or str(UUID(ticket)) != ticket:
            return False
    except (TypeError, ValueError, KeyError):
        return False

    endpoint = tags_of(instance(PRIMARY)).get("endpoint", "")
    if not valid_endpoint(endpoint):
        return False
    request = Request(
        endpoint + "/jackcity-queue",
        data=json.dumps({"action": "status", "id": ticket}).encode(),
        headers={"Origin": ORIGIN, "Content-Type": "text/plain", "User-Agent": USER_AGENT},
    )
    try:
        with urlopen(request, timeout=2) as response:
            reply = json.load(response)
            return reply.get("state") == "waiting" and reply.get("position") == 1
    except (OSError, ValueError):
        return False


def wake(start, now):
    machine = instance()
    state = machine["State"]["Name"]
    tags = tags_of(machine)
    if start and state in {"stopped", "pending", "running", "stopping"}:
        tag(activity=now)
    if start and state == "stopped":
        tag(command="", commandAt=0, endpoint="")
        ec2.start_instances(InstanceIds=[INSTANCE])
        return {"state": "starting"}
    if state != "running":
        return {"state": "starting" if state in {"pending", "stopping"} else "offline"}
    endpoint, ready = discover(tags, now)
    result = {"state": "ready" if ready else "starting"}
    if valid_endpoint(endpoint):
        result["endpoint"] = endpoint
    return result


def reap(now):
    machine = instance()
    if machine["State"]["Name"] != "running":
        return
    tags = tags_of(machine)
    # Leave a manually started server alone until it has participated in this flow.
    if "activity" not in tags:
        return
    health = stream_health(tags.get("endpoint"))
    if health.get("visitors", 0):
        tag(activity=now)
    elif now - int(tags["activity"]) >= IDLE_SECONDS:
        ec2.stop_instances(InstanceIds=[INSTANCE])


def response(status, body):
    return {"statusCode": status, "headers": {
        "Access-Control-Allow-Origin": ORIGIN, "Cache-Control": "no-store",
        "Content-Type": "application/json",
    }, "body": json.dumps(body)}


def handler(event, _context):
    now = int(time.time())
    if event.get("source") == "aws.events":
        reap(now)
        return
    headers = {key.lower(): value for key, value in event.get("headers", {}).items()}
    if headers.get("origin") != ORIGIN:
        return response(403, {"state": "forbidden"})
    method = event.get("requestContext", {}).get("http", {}).get("method")
    if method not in {"POST", "GET"}:
        return response(405, {"state": "invalid"})
    if PRIMARY and method == "POST" and not first_in_primary_queue(event.get("body", "")):
        return response(403, {"state": "waiting"})
    return response(200, wake(method == "POST", now))
