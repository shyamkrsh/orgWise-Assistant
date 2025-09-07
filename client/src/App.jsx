import React, { useState } from "react";
import axios from "axios";
import toast, { Toaster } from "react-hot-toast";

export default function App() {
  const [question, setQuestion] = useState("");
  const [chat, setChat] = useState([]);
  const [file, setFile] = useState(null);
  const [url, setUrl] = useState("");
  const [loading, setLoading] = useState(false);

  const handleUploadFile = async () => {
    if (!file) return toast.error("Select a file first!");
    setLoading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await axios.post("http://localhost:5000/upload", formData);
      toast.success(res.data.message);
    } catch (err) {
      toast.error(err.response?.data?.error || "Upload failed");
    }
    setLoading(false);
  };

  const handleUploadURL = async () => {
    if (!url) return toast.error("Enter a website URL!");
    setLoading(true);
    try {
      const res = await axios.post("http://localhost:5000/extract-url", {
        url,
        org: "org123",
      });
      toast.success(res.data.message);
    } catch (err) {
      toast.error(err.response?.data?.error || "Failed to fetch website");
    }
    setLoading(false);
  };

  const handleSendQuestion = async () => {
    if (!question.trim()) return;
    setChat((prev) => [...prev, { user: question, bot: "..." }]);
    setLoading(true);
    try {
      const res = await axios.post("http://localhost:5000/query", {
        question,
        org: "org123",
      });
      setChat((prev) => {
        const newChat = [...prev];
        newChat[newChat.length - 1].bot = res.data.answer;
        return newChat;
      });
    } catch (err) {
      toast.error(err.response?.data?.error || "Failed to get answer");
      setChat((prev) => {
        const newChat = [...prev];
        newChat[newChat.length - 1].bot = "Error!";
        return newChat;
      });
    }
    setQuestion("");
    setLoading(false);
  };

  return (
    <div className="app-container">
      <Toaster />
      <h1>AI Agent Dashboard</h1>

      {/* Upload Section */}
      <div className="section">
        <h2>Upload File or Website</h2>
        <div className="flex flex-col md-flex-row gap-4">
          <input
            type="file"
            onChange={(e) => setFile(e.target.files[0])}
            className="input-field md-w-1-2"
          />
          <button
            onClick={handleUploadFile}
            className="button button-blue"
            disabled={loading}
          >
            Upload File
          </button>
        </div>

        <div className="flex flex-col md-flex-row gap-4 mt-4">
          <input
            type="text"
            placeholder="Enter website URL"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            className="input-field md-w-1-2"
          />
          <button
            onClick={handleUploadURL}
            className="button button-green"
            disabled={loading}
          >
            Upload URL
          </button>
        </div>
      </div>

      {/* Chat Section */}
      <div className="section">
        <h2>Chat with AI</h2>
        <div className="chat-box">
          {chat.map((c, idx) => (
            <div key={idx} className="chat-message">
              <div className="user-label">You:</div>
              <div className="mb-1">{c.user}</div>
              <div className="bot-label">AI:</div>
              <div>{c.bot}</div>
            </div>
          ))}
        </div>
        <div className="flex gap-2">
          <input
            type="text"
            placeholder="Ask a question..."
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            className="input-field flex-1"
            onKeyDown={(e) => e.key === "Enter" && handleSendQuestion()}
          />
          <button
            onClick={handleSendQuestion}
            className="button button-purple"
            disabled={loading}
          >
            Send
          </button>
        </div>
      </div>
    </div>
  );
}
