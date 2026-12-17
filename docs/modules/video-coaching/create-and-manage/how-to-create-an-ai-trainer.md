---
id: how-to-create-an-ai-trainer
title: "How to create an AI Trainer"
description: "Set up an AI Trainer with knowledge bases, avatar and voice settings, and a deployment entry point."
slug: how-to-create-an-ai-trainer
sidebar_position: 406
last_update:
  date: 2026-12-02
  author: release-pipeline@smartwinnr.com
customProps:
  roles: [editor, admin, orgadmin, lamadmin, superadmin]
  tags: [video-coaching]
draft: true
---
{/* release-draft: tag=v3.60.92 issue=783 url=https://git.mobillionlabs.com/quizprompt/newquiz/-/issues/783 rev=e3691a90b28b */}
{/* release-update: issue=783 summary="New article" */}

> **At a glance** - Create an AI Trainer when you want employees to ask questions by voice and get answers from approved knowledge bases. You can also choose the avatar, voice, and launch point for the trainer.

An AI Trainer lets employees talk to an avatar and get plain-language answers from the knowledge bases you attach. You set up the trainer from your agent list, then publish it for use in the app.

## When to use this

Use an AI Trainer when you want a voice-based coaching experience for company knowledge.

- You want employees to ask questions about how your organization works.
- You want answers to come only from selected knowledge bases.
- You want to choose the trainer's avatar and voice.
- You want to launch the trainer from a menu item in the app.

## Steps

### 1. Create the trainer
Go to **Agents > My Agents > Create > AI Trainer**.

This starts a new trainer based on the AI Trainer blueprint.

### 2. Add knowledge bases
Open **Inputs & Context** and add the knowledge bases you want the trainer to use.

The trainer answers from these knowledge bases in plain words and with a polite tone.

### 3. Set the avatar and voice
Open **Avatar & Voice** and choose the avatar and voice for the trainer.

These settings control how the trainer looks and sounds during a session.

### 4. Add a deployment entry point
Open **Deployment** and add a menu-item entry point.

This lets employees launch the trainer from the app.

### 5. Publish the trainer
Publish the trainer when your setup is complete.

Publishing checks that the required knowledge bases are in place before the trainer goes live.

## Things to know

:::note
You may see the AI Trainer option only when the feature is available in your environment. If you do not see it, contact SmartWinnr support.
:::

:::note
If you add a data source switch on the trainer, it is saved with the setup.
:::