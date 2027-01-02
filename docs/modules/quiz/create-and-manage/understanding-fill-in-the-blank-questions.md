---
id: 5fd4623dc868cb6df3a80fe9
title: "How to create fill-in-the-blank quiz questions"
description: "Learn to create 'Fill-In-The-Blank' questions in SmartWinnr, allowing participants to provide specific text answers for assessment."
slug: how-to-create-fill-in-the-blank-questions
sidebar_position: 41
last_update:
  date: 2027-01-02
  author: Aswani TK
source:
  helpscout_id: 5fd4623dc868cb6df3a80fe9
  helpscout_url: >-
    https://help.smartwinnr.com/article/41-how-to-create-fill-in-the-blank-question
customProps:
  roles: [editor, admin, orgadmin, lamadmin, superadmin]
tags: ["quiz"]
draft: false
---

> **At a glance** - Fill-in-the-blank questions let participants provide specific text answers. Use them when you want to assess recall with exact or partial text matching.

Fill-in-the-blank questions let participants write text answers. The answers they give must match the correct answers you provide.

## When to use this

Use this question type when you want to assess learners' knowledge by requiring specific text answers. It works well for testing recall of facts or concepts.

- Use it when the answer must match a known term or phrase.
- Use it when you want to score responses by exact text, partial text, or word order.
- Use it when you want to add feedback after learners complete the quiz.

**Here is how you can create a 'Fill in the Blanks' question.**

### 1. Navigate to the Question Bank

Navigate to **EDITOR > LEARNING AND KNOWLEDGE > Questions and Quizzes > Question Bank**.

### 2. Add a New Question

Click the **'Add question'** button at the top right corner.

![Adding a new question](/img/helpscout/authored/understanding-fill-in-the-blank-questions-mye2t1hm.png)

### 3. Select Question Template

On the **'Create new Question'** page, select **‘Fill in the blanks’** as the Question Template.

![Selecting the template](/img/helpscout/authored/understanding-fill-in-the-blank-questions-myb6h6m1.png)

In the Question Template, you have 4 question steps to fill in.

1. **Basics**

Here you can fill in all the basic details, like Business Unit, Question tags, and Resource tags.

![Filling Basic Details](/img/helpscout/authored/understanding-fill-in-the-blank-questions-myb6q3qv.png)

Business Unit: Editors in this business unit can find this question and add it to quizzes. It cannot be changed after the question is created.

Question tags: In SmartWinnr, every question requires at least one category and tag. Categories are predefined by your administrator. You can select one or more category-tag combinations that best define a question.

Resource tags: Extra details your organization records for each question, used to find it in the question bank.

Click **"Next: Question and answers"** to go to the next section, or click **"Question and answers"** from the options in the left-hand section.

2. **Question and answers**

![Enter the questions and options](/img/helpscout/authored/understanding-fill-in-the-blank-questions-myb814ez.png)

Question: Enter your question in the **‘Question’** field.

Add Translation: You can create the question in a different language. By default, the question is created in English. If you want to make the question in another language as well, add the language by clicking **"Add Translation"** at the top right corner of this section. It opens the following popup:

![adding traslations](/img/helpscout/authored/understanding-fill-in-the-blank-questions-myb9kszt.png)

Choose the language you want to add the translations to, and add the translations in the corresponding question text area.

Answers: Enter the appropriate answers for the question in the **‘Blank’** fields. Click **"Add blank"** to add more options.

How it is matched: You can select the Match Type as **‘Exact Match’**, **‘Partial Match’**, or **‘Ordered Partial Match’**.

The Match Type option determines how the answer provided by the quiz taker is matched with the correct answer for the question. There are three different match types for a fill-in-the-blanks question:

- **Exact Match** - When the **Exact Match** option is enabled for a fill-in-the-blanks question, participants are awarded points only if their response exactly matches the predefined correct answer. This includes strict adherence to spelling, capitalization, and formatting.

  For example, if the correct answer is **“Delhi”**, responses such as **“delhi”** or **“New Delhi”** are not considered correct.

- **Partial Match** - When the **Partial Match** option is selected, participants receive points if their response sufficiently matches the correct answer. This option requires you to define a **Match Threshold**, which represents the minimum percentage similarity required between the participant’s response and the correct answer.

  For example, if the correct answer is **“Delhi”** and the Match Threshold is set to **60%**, responses such as **“Delhi”** or **“New Delhi”** are accepted as correct.

You can check whether variations of the answer are valid or invalid with the check option against the item.

![partial scoring](/img/helpscout/authored/understanding-fill-in-the-blank-questions-mybh5p2w.png)

- **Ordered Partial Match** - When the **Ordered Partial Match** option is enabled for a fill-in-the-blanks question, participants are awarded points only if their response matches the correct answer and preserves the correct word order. In addition, the response must meet the configured Match Threshold, which defines the minimum required percentage similarity. For example, if the correct answer is **United States of America** and the Match Threshold is set to **85%**, responses such as **“The United States”** or **“America”** are considered correct. However, a response like **“United States America,”** which does not maintain the correct word order, is marked incorrect.

Click **"Next: Scoring"** to move to the next page or click “Scoring” from the options in the left-hand section.

3. **Scoring**

Points: Add the total score for the question here.

Partial scoring:

1. When On: Learners earn part of the points for each part they answer correctly.

2. When Off: Learners earn the points only when the whole answer is correct.

Accept answers in any order:

1. When On: An answer counts wherever the learner types it, as long as every correct answer is there.

2. When Off: Each answer must be typed in its own blank.

Click **"Next:Feedback"** to move to the next section, or click “Feedback” from the options in the left-hand section.

4. **Feedback**

![Adding feedback](/img/helpscout/authored/understanding-fill-in-the-blank-questions-myb99ucm.png)

**When the answer is correct** appears to users who answer the question correctly, while **When the answer is wrong** appears to users who answer the question incorrectly.

Kindly ignore the **Reviewer Notes** section for Fill in the Blanks questions, as it is not applicable to this question type.

Once you have filled in the required details of the question, click **'SAVE'** to save the question.

## Note on Copying Questions from Microsoft Word

Microsoft Word adds certain hidden characters and markups to every document. If you directly copy text from a Word document, these hidden artifacts can create problems, especially on mobile devices. To avoid this issue, if you are copying any question from a Word document, follow these steps:

1. Copy the text from the Word document into Notepad. This removes all hidden markups.
2. Then copy the text from Notepad into SmartWinnr → Question box.

## Question Content

Questions can include plain text, videos, images, hyperlinks, and audio to improve clarity, engagement, and learning effectiveness. The following are the different content options available for questions:

- **Text** - If it's just a text question, you can simply write it in the box.

- **Videos** - You can pose a question through a video as well. Choose videos of products, product demonstrations, customer feedback, or customer stories, and ask questions based on them. Click the video icon. You can add your own videos to the question or videos from YouTube, Box, and Brainshark.

  [Learn how to add different videos to a question](/modules/quiz/features/how-to-add-a-video-to-a-question)

- **Images** - Images or pictures can be sent with a question by clicking the image icon. Then click **'Choose File'** to select the required files from the computer.

  [Learn how to add an image to the question](/modules/quiz/features/how-to-add-an-image-to-the-question)

- **Links** - You can also insert a link with the question by clicking the links icon.

  [Learn how to embed a link into the question](/modules/quiz/features/how-to-embed-a-link-into-the-question)

- **Audio** - You can also send an audio file with the question by clicking the Audio icon.

  [Learn how to embed an audio file into the question](/modules/quiz/features/how-to-add-an-audio-file-to-a-question)

## How do the participants see the question?

This is an example of how participants see the fill in the blanks question in the User View.

![user view](/img/helpscout/authored/understanding-fill-in-the-blank-questions-mr1jdo4x.png)