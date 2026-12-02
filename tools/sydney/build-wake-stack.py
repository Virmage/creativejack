"""Assemble the Sydney wake controller stack for the existing EC2 instance."""
import json
from pathlib import Path

root = Path(__file__).resolve().parent
instance = {"Ref": "InstanceId"}
role = {"Fn::GetAtt": ["WakeRole", "Arn"]}
function = {"Ref": "WakeFunction"}
function_arn = {"Fn::GetAtt": ["WakeFunction", "Arn"]}
document = {"Ref": "DiscoverDocument"}


def sub(value):
    return {"Fn::Sub": value}


def resource(kind, **properties):
    return {"Type": f"AWS::{kind}", "Properties": properties}


def allow(action, targets, **extra):
    return {"Effect": "Allow", "Action": action, "Resource": targets, **extra}


instance_arn = sub("arn:${AWS::Partition}:ec2:${AWS::Region}:${AWS::AccountId}:instance/${InstanceId}")
document_arn = sub("arn:${AWS::Partition}:ssm:${AWS::Region}:${AWS::AccountId}:document/${DiscoverDocument}")
stack = {
    "AWSTemplateFormatVersion": "2010-09-09",
    "Parameters": {
        "InstanceId": {"Type": "AWS::EC2::Instance::Id"},
        "PrimaryInstanceId": {"Type": "String", "Default": "", "AllowedPattern": r"(i-[0-9a-f]+)?"},
        "NamedEndpoint": {"Type": "String", "Default": "", "AllowedPattern": r"(https://stream(-2)?\.creativejack\.xyz)?"},
    },
    "Resources": {
        "DiscoverDocument": resource("SSM::Document", DocumentType="Command", UpdateMethod="NewVersion", Content={
            "schemaVersion": "2.2",
            "description": "Start or locate the JACKCITY signalling tunnel",
            "mainSteps": [{
                "action": "aws:runPowerShellScript", "name": "discoverStream",
                "inputs": {
                    "timeoutSeconds": "30",
                    "runCommand": (root / "discover-stream.ps1").read_text().splitlines(),
                },
            }],
        }),
        "WakeRole": resource("IAM::Role", AssumeRolePolicyDocument={
            "Version": "2012-10-17", "Statement": [{
                "Effect": "Allow", "Principal": {"Service": "lambda.amazonaws.com"},
                "Action": "sts:AssumeRole",
            }],
        }, Policies=[{"PolicyName": "WakeOnlyTheJackcityInstance", "PolicyDocument": {
            "Version": "2012-10-17", "Statement": [
                allow("ec2:DescribeInstances", "*"),
                allow(["ec2:StartInstances", "ec2:StopInstances"], instance_arn),
                allow("ec2:CreateTags", instance_arn, Condition={
                    "ForAllValues:StringEquals": {"aws:TagKeys": [
                        "jackcity:activity", "jackcity:endpoint", "jackcity:command", "jackcity:commandAt",
                    ]},
                }),
                allow("ssm:SendCommand", [instance_arn, document_arn]),
                allow("ssm:GetCommandInvocation", "*"),
                allow(["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"],
                      sub("arn:${AWS::Partition}:logs:${AWS::Region}:${AWS::AccountId}:log-group:/aws/lambda/${AWS::StackName}-wake*")),
            ],
        }}]),
        "WakeFunction": resource("Lambda::Function", FunctionName=sub("${AWS::StackName}-wake"),
                                 Role=role, Handler="index.handler", Runtime="python3.12",
                                 Code={"ZipFile": (root / "wake.py").read_text()},
                                 Timeout=15, Environment={
                                     "Variables": {
                                         "INSTANCE": instance,
                                         "DOCUMENT": document,
                                         "PRIMARY_INSTANCE": {"Ref": "PrimaryInstanceId"},
                                         "NAMED_ENDPOINT": {"Ref": "NamedEndpoint"},
                                     },
                                 }),
        "PublicUrl": resource("Lambda::Url", AuthType="NONE", TargetFunctionArn=function_arn),
        "UrlPermission": resource("Lambda::Permission", Action="lambda:InvokeFunctionUrl",
                                  FunctionName=function, Principal="*", FunctionUrlAuthType="NONE"),
        "InvokePermission": resource("Lambda::Permission", Action="lambda:InvokeFunction",
                                     FunctionName=function, Principal="*", InvokedViaFunctionUrl=True),
        "IdleCheck": resource("Events::Rule", ScheduleExpression="rate(1 minute)",
                              Targets=[{"Id": "WakeController", "Arn": function_arn}]),
        "IdlePermission": resource("Lambda::Permission", Action="lambda:InvokeFunction",
                                   FunctionName=function, Principal="events.amazonaws.com",
                                   SourceArn={"Fn::GetAtt": ["IdleCheck", "Arn"]}),
    },
    "Outputs": {"WakeUrl": {"Value": {"Fn::GetAtt": ["PublicUrl", "FunctionUrl"]}}},
}
print(json.dumps(stack))
